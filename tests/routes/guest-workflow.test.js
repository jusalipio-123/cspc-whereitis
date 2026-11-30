const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');
const reportModel = require('../../models/reportModel');
const claimModel = require('../../models/claimModel');
const migrate = require('../../lib/migrate');

const createdReportIds = [];

afterAll(async () => {
  for (const id of createdReportIds) {
    await pool.execute('DELETE FROM reports WHERE id = ?', [id]);
  }
  await pool.end();
});

async function csrfFor(agent, path) {
  const page = await agent.get(path);
  expect(page.status).toBe(200);
  const match = page.text.match(/name="_csrf"\s+value="([^"]+)"/);
  expect(match, `CSRF input missing on ${path}`).toBeTruthy();
  return match[1];
}

async function signIn(agent, email, password) {
  const token = await csrfFor(agent, '/sign-in');
  return agent.post('/sign-in').type('form').send({ email, password, _csrf: token });
}

async function createGuestReport() {
  const [[category]] = await pool.query('SELECT id FROM categories WHERE is_other = 0 ORDER BY id LIMIT 1');
  const [[location]] = await pool.query('SELECT id FROM locations WHERE is_other = 0 ORDER BY id LIMIT 1');
  const report = await reportModel.createGuest({
    kind: 'found',
    category_id: category.id,
    location_id: location.id,
    title: 'Test guest item ' + Math.random().toString(36).slice(2, 9),
    description: 'A distinctive item submitted for the guest review workflow test.',
    occurred_on: new Date().toISOString().slice(0, 10),
    submitter_ip_hash: 'a'.repeat(64),
  });
  createdReportIds.push(report.id);
  return report;
}

async function createRegisteredReport(ownerId) {
  const [[category]] = await pool.query('SELECT id FROM categories WHERE is_other = 0 ORDER BY id LIMIT 1');
  const [[location]] = await pool.query('SELECT id FROM locations WHERE is_other = 0 ORDER BY id LIMIT 1');
  const report = await reportModel.create({
    user_id: ownerId,
    kind: 'found',
    category_id: category.id,
    location_id: location.id,
    title: 'Test registered item ' + Math.random().toString(36).slice(2, 9),
    description: 'A distinctive registered item for the claim permission test.',
    occurred_on: new Date().toISOString().slice(0, 10),
    holding_location: 'CSPC Lost and Found Office',
  });
  createdReportIds.push(report.id);
  return report;
}

async function findUser(email) {
  const [rows] = await pool.execute('SELECT id FROM users WHERE email = ?', [email]);
  expect(rows).toHaveLength(1);
  return rows[0];
}

describe('guest found-item workflow', () => {
  it('returns previously public guest reports without a receipt to the staff queue', async () => {
    const report = await createGuestReport();
    await pool.execute(
      `UPDATE reports
          SET moderation_status = 'approved', moderated_at = NOW()
        WHERE id = ?`,
      [report.id]
    );

    await migrate.run();

    const current = await reportModel.findByReference(report.reference_no);
    expect(current.moderation_status).toBe('pending');
    expect(current.moderated_at).toBeNull();
  });

  it('requires staff to record physical receipt before publishing a guest report', async () => {
    const staff = await findUser('staff.test@cspc.edu.ph');
    const report = await createGuestReport();
    const agent = request.agent(app);
    await signIn(agent, 'staff.test@cspc.edu.ph', 'StaffPass123!');

    let token = await csrfFor(agent, '/admin/moderation');
    const premature = await agent.post(`/admin/moderation/${report.reference_no}/approve`)
      .type('form').send({ _csrf: token });
    expect(premature.status).toBe(303);

    let current = await reportModel.findByReference(report.reference_no);
    expect(current.moderation_status).toBe('pending');
    expect(current.office_received_at).toBeNull();
    expect((await request(app).get(`/reports/${report.reference_no}`)).status).toBe(404);

    token = await csrfFor(agent, '/admin/moderation');
    const received = await agent.post(`/admin/moderation/${report.reference_no}/received`)
      .type('form').send({ _csrf: token, received_location: 'campus_gate_guard' });
    expect(received.status).toBe(303);

    current = await reportModel.findByReference(report.reference_no);
    expect(current.office_received_location).toBe('campus_gate_guard');
    expect(current.office_received_by).toBe(staff.id);
    expect(current.holding_location).toBe('Campus guard at gate');

    token = await csrfFor(agent, '/admin/moderation');
    const approved = await agent.post(`/admin/moderation/${report.reference_no}/approve`)
      .type('form').send({ _csrf: token });
    expect(approved.status).toBe(303);
    current = await reportModel.findByReference(report.reference_no);
    expect(current.moderation_status).toBe('approved');
    const publicPage = await request(app).get(`/reports/${report.reference_no}`);
    expect(publicPage.status).toBe(200);
    expect(publicPage.text).toContain('Campus guard at gate');
    expect(publicPage.text).toContain('No CSPC account?');

    token = await csrfFor(agent, `/reports/${report.reference_no}`);
    const returned = await agent.post(`/admin/staff/reports/${report.reference_no}/status`)
      .type('form').send({ _csrf: token, to_status: 'returned', returned_to: 'Walk-in claimant' });
    expect(returned.status).toBe(303);
    current = await reportModel.findByReference(report.reference_no);
    expect(current.status).toBe('returned');
    expect(current.returned_to).toBe('Walk-in claimant');
  });

  it('lets Staff/Admin decide guest claims, but not their own claims or registered-report claims', async () => {
    const staff = await findUser('staff.test@cspc.edu.ph');
    const student = await findUser('student.test@cspc.edu.ph');
    const owner = await findUser('owner.test@cspc.edu.ph');
    const guestReport = await createGuestReport();
    await reportModel.recordOfficeReceipt(guestReport.id, 'lost_found_office', staff.id);
    await reportModel.moderate(guestReport.id, 'approved', staff.id);

    const guestClaim = await claimModel.create({
      report_id: guestReport.id,
      claimant_user_id: student.id,
      proof_text: 'I can identify the exact contents and the place where I lost this item.',
      distinguishing_features: 'There is a small blue mark beside the zipper and a name tag inside.',
    });

    const staffAgent = request.agent(app);
    await signIn(staffAgent, 'staff.test@cspc.edu.ph', 'StaffPass123!');
    const reviewPage = await staffAgent.get(`/claims/${guestClaim.id}`);
    expect(reviewPage.status).toBe(200);
    expect(reviewPage.text).toContain('Staff/Admin review claims on guest reports');

    let token = await csrfFor(staffAgent, `/claims/${guestClaim.id}`);
    const decided = await staffAgent.post(`/claims/${guestClaim.id}/approve`)
      .type('form').send({ _csrf: token });
    expect(decided.status).toBe(303);
    expect((await claimModel.findById(guestClaim.id)).status).toBe('approved');

    const ownGuestReport = await createGuestReport();
    await reportModel.recordOfficeReceipt(ownGuestReport.id, 'campus_gate_guard', staff.id);
    await reportModel.moderate(ownGuestReport.id, 'approved', staff.id);
    const staffClaim = await claimModel.create({
      report_id: ownGuestReport.id,
      claimant_user_id: staff.id,
      proof_text: 'I can identify the exact contents and the place where I lost this item.',
      distinguishing_features: 'There is a small red mark beside the zipper and a label inside.',
    });
    token = await csrfFor(staffAgent, `/claims/${staffClaim.id}`);
    const selfDecision = await staffAgent.post(`/claims/${staffClaim.id}/approve`)
      .type('form').send({ _csrf: token });
    expect(selfDecision.status).toBe(403);
    expect((await claimModel.findById(staffClaim.id)).status).toBe('pending');

    const registeredReport = await createRegisteredReport(owner.id);
    const registeredClaim = await claimModel.create({
      report_id: registeredReport.id,
      claimant_user_id: student.id,
      proof_text: 'I can identify the exact contents and the place where I lost this item.',
      distinguishing_features: 'There is a small green mark beside the zipper and a label inside.',
    });
    const staffDenied = await staffAgent.get(`/claims/${registeredClaim.id}`);
    expect(staffDenied.status).toBe(404);

    const ownerAgent = request.agent(app);
    await signIn(ownerAgent, 'owner.test@cspc.edu.ph', 'OwnerPass123!');
    token = await csrfFor(ownerAgent, `/claims/${registeredClaim.id}`);
    const ownerDecision = await ownerAgent.post(`/claims/${registeredClaim.id}/approve`)
      .type('form').send({ _csrf: token });
    expect(ownerDecision.status).toBe(303);
    expect((await claimModel.findById(registeredClaim.id)).status).toBe('approved');
  });
});
