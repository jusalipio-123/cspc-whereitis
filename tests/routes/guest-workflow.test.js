const request = require('supertest');
const app = require('../../app');
const { pool } = require('../../db');
const reportModel = require('../../models/reportModel');
const claimModel = require('../../models/claimModel');
const guestClaimRequestModel = require('../../models/guestClaimRequestModel');
const belongingModel = require('../../models/belongingModel');
const notificationModel = require('../../models/notificationModel');
const migrate = require('../../lib/migrate');

const createdReportIds = [];
const createdBelongings = [];

afterAll(async () => {
  for (const belonging of createdBelongings) {
    await pool.execute('DELETE FROM notifications WHERE body LIKE ?', ['%' + belonging.tag_code + '%']);
    await pool.execute('DELETE FROM belongings WHERE id = ?', [belonging.id]);
  }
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
    guest_dropoff_location: 'lost_found_office',
    submitter_ip_hash: 'a'.repeat(64),
  });
  createdReportIds.push(report.id);
  return report;
}

async function createRegisteredReport(ownerId, kind = 'found') {
  const [[category]] = await pool.query('SELECT id FROM categories WHERE is_other = 0 ORDER BY id LIMIT 1');
  const [[location]] = await pool.query('SELECT id FROM locations WHERE is_other = 0 ORDER BY id LIMIT 1');
  const report = await reportModel.create({
    user_id: ownerId,
    kind,
    category_id: category.id,
    location_id: location.id,
    title: 'Test registered ' + kind + ' item ' + Math.random().toString(36).slice(2, 9),
    description: 'A distinctive registered item for the claim permission test.',
    occurred_on: new Date().toISOString().slice(0, 10),
    holding_location: 'CSPC Lost and Found Office',
  });
  createdReportIds.push(report.id);
  return report;
}

async function createTaggedItem(ownerId) {
  const [[category]] = await pool.query('SELECT id FROM categories WHERE is_other = 0 ORDER BY id LIMIT 1');
  const belonging = await belongingModel.create({
    user_id: ownerId,
    title: 'Test QR recovery item ' + Math.random().toString(36).slice(2, 9),
    category_id: category.id,
    brand_model: 'Test model',
    public_note: 'A test QR item for the staff handoff workflow.',
  });
  createdBelongings.push(belonging);
  return belonging;
}

async function findUser(email) {
  const [rows] = await pool.execute('SELECT id FROM users WHERE email = ?', [email]);
  expect(rows).toHaveLength(1);
  return rows[0];
}

function reportCard(html, referenceNo) {
  const referenceIndex = html.indexOf(`<code>${referenceNo}</code>`);
  expect(referenceIndex).toBeGreaterThan(-1);
  const start = html.lastIndexOf('<article class="custody ', referenceIndex);
  const end = html.indexOf('</article>', referenceIndex);
  expect(start).toBeGreaterThan(-1);
  expect(end).toBeGreaterThan(start);
  return html.slice(start, end);
}

describe('guest found-item workflow', () => {
  it('does not offer a claim button to the person who posted a found report', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const report = await createRegisteredReport(owner.id);

    const ownerAgent = request.agent(app);
    await signIn(ownerAgent, 'owner.test@cspc.edu.ph', 'OwnerPass123!');
    const ownerBoard = await ownerAgent.get('/reports?kind=found');
    expect(ownerBoard.status).toBe(200);
    expect(reportCard(ownerBoard.text, report.reference_no))
      .not.toContain(`/claims/new?report=${report.reference_no}`);

    const otherAgent = request.agent(app);
    await signIn(otherAgent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const otherBoard = await otherAgent.get('/reports?kind=found');
    expect(otherBoard.status).toBe(200);
    expect(reportCard(otherBoard.text, report.reference_no))
      .toContain(`/claims/new?report=${report.reference_no}`);
  });

  it('requires a planned drop-off location before accepting a guest report', async () => {
    const agent = request.agent(app);
    const form = await agent.get('/reports/new?kind=found');
    const formToken = form.text.match(/name="form_token"\s+value="([^"]+)"/);
    expect(formToken).toBeTruthy();
    const csrf = form.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(csrf).toBeTruthy();
    const [[category]] = await pool.query('SELECT id FROM categories WHERE is_other = 0 ORDER BY id LIMIT 1');
    const [[location]] = await pool.query('SELECT id FROM locations WHERE is_other = 0 ORDER BY id LIMIT 1');
    const title = 'Missing drop-off test ' + Math.random().toString(36).slice(2, 9);

    await new Promise((resolve) => setTimeout(resolve, 4100));
    const submitted = await agent.post('/reports/guest').type('form').send({
      _csrf: csrf[1],
      form_token: formToken[1],
      website: '',
      kind: 'found',
      category_id: category.id,
      location_id: location.id,
      title,
      description: 'A distinctive guest report without its required planned drop-off.',
      occurred_on: new Date().toISOString().slice(0, 10),
    });

    expect(submitted.status).toBe(422);
    expect(submitted.text).toContain('id="err-dropoff"');
    const [reports] = await pool.execute('SELECT id FROM reports WHERE title = ?', [title]);
    expect(reports).toHaveLength(0);
  });

  it('privately notifies a tagged-item owner only after staff confirms physical receipt', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const staff = await findUser('staff.test@cspc.edu.ph');
    const belonging = await createTaggedItem(owner.id);
    const finderAgent = request.agent(app);
    const guestForm = await finderAgent.get('/reports/new?kind=found');
    expect(guestForm.status).toBe(200);
    expect(guestForm.text).toContain('Scan or enter a QR code');
    expect(guestForm.text).toContain('href="/qr/scan"');
    expect(guestForm.text).toContain('name="guest_dropoff_location"');
    const scannerPage = await finderAgent.get('/qr/scan');
    expect(scannerPage.status).toBe(200);
    expect(scannerPage.text).toContain('Or enter sticker / reference code');

    const scanPage = await finderAgent.get('/qr/' + encodeURIComponent(belonging.tag_code));
    expect(scanPage.status).toBe(200);
    const formToken = scanPage.text.match(/name="form_token"\s+value="([^"]+)"/);
    expect(formToken).toBeTruthy();
    const csrf = scanPage.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(csrf).toBeTruthy();

    await new Promise((resolve) => setTimeout(resolve, 1100));
    const submitted = await finderAgent.post('/qr/' + encodeURIComponent(belonging.tag_code) + '/message')
      .type('form')
      .send({
        _csrf: csrf[1],
        form_token: formToken[1],
        website: '',
        message: 'I found this beside the library entrance.',
        found_location: 'Main Library entrance',
        finder_name: 'Guest Finder',
        finder_contact: 'guest@example.test',
      });
    expect(submitted.status).toBe(303);
    expect(submitted.headers.location).toContain('handoff=1');

    const [alerts] = await pool.execute(
      'SELECT id, awaiting_office_receipt, office_received_at FROM belonging_alerts WHERE belonging_id = ?',
      [belonging.id]
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0].awaiting_office_receipt).toBe(1);
    expect(alerts[0].office_received_at).toBeNull();
    expect(await belongingModel.listAlerts(belonging.id)).toHaveLength(0);
    let [notifications] = await pool.execute(
      `SELECT id FROM notifications
        WHERE user_id = ? AND type = 'belonging_found' AND body LIKE ?`,
      [owner.id, '%' + belonging.tag_code + '%']
    );
    expect(notifications).toHaveLength(0);

    const staffAgent = request.agent(app);
    await signIn(staffAgent, 'staff.test@cspc.edu.ph', 'StaffPass123!');
    let queue = await staffAgent.get('/admin/staff');
    expect(queue.status).toBe(200);
    expect(queue.text).toContain(belonging.tag_code);
    expect(queue.text).toMatch(/class="staff-queue__count">1 pending<\/span>/);
    expect(queue.text).toContain(`data-qr-scanner-target="qr-proof-ref-${alerts[0].id}"`);
    let queueCsrf = queue.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(queueCsrf).toBeTruthy();
    const invalidQr = await staffAgent.post('/admin/staff/qr-alerts/' + alerts[0].id + '/received')
      .type('form')
      .send({
        _csrf: queueCsrf[1],
        received_location: 'lost_found_office',
        proof_type: 'qr_code',
        proof_reference: 'CSPC-LF-2099-ABCDE',
      });
    expect(invalidQr.status).toBe(303);
    const [stillPending] = await pool.execute(
      'SELECT awaiting_office_receipt FROM belonging_alerts WHERE id = ?',
      [alerts[0].id]
    );
    expect(stillPending[0].awaiting_office_receipt).toBe(1);

    queue = await staffAgent.get('/admin/staff');
    queueCsrf = queue.text.match(/name="_csrf"\s+value="([^"]+)"/);
    const received = await staffAgent.post('/admin/staff/qr-alerts/' + alerts[0].id + '/received')
      .type('form')
      .send({
        _csrf: queueCsrf[1],
        received_location: 'lost_found_office',
        proof_type: 'qr_code',
        proof_reference: belonging.tag_code,
      });
    expect(received.status).toBe(303);

    const updatedAlerts = await belongingModel.listAlerts(belonging.id);
    expect(updatedAlerts[0].awaiting_office_receipt).toBe(0);
    expect(updatedAlerts[0].office_received_location).toBe('lost_found_office');
    expect(updatedAlerts[0].office_received_by).toBe(staff.id);
    expect(updatedAlerts[0].office_received_at).toBeTruthy();
    expect(updatedAlerts[0].office_received_proof_type).toBe('qr_code');
    expect(updatedAlerts[0].office_received_proof_ref).toBe(belonging.tag_code);
    [notifications] = await pool.execute(
      `SELECT id FROM notifications
        WHERE user_id = ? AND type = 'belonging_found' AND body LIKE ?`,
      [owner.id, '%' + belonging.tag_code + '%']
    );
    expect(notifications).toHaveLength(1);
    expect(await belongingModel.listGuestAlertsNeedingReceipt()).not.toContainEqual(
      expect.objectContaining({ id: alerts[0].id })
    );
  });

  it('stores the planned drop-off and notifies Staff/Admin in-app about guest reports', async () => {
    const report = await createGuestReport();
    expect(report.guest_dropoff_location).toBe('lost_found_office');

    await notificationModel.notifyStaffOfGuestReport(report);
    const [recipients] = await pool.execute(
      `SELECT n.user_id, u.role
         FROM notifications n
         JOIN users u ON u.id = n.user_id
        WHERE n.report_id = ? AND n.type = 'guest_report_submitted'`,
      [report.id]
    );
    const [staffUsers] = await pool.execute(
      "SELECT id FROM users WHERE role IN ('staff', 'admin')"
    );
    expect(recipients.map((row) => row.user_id).sort()).toEqual(
      staffUsers.map((row) => row.id).sort()
    );
    expect(recipients.length).toBeGreaterThan(0);
  });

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

    const moderationPage = await agent.get('/admin/moderation');
    expect(moderationPage.status).toBe(200);
    expect(moderationPage.text).toContain(`data-qr-scanner-target="proof-ref-${report.id}"`);
    token = moderationPage.text.match(/name="_csrf"\s+value="([^"]+)"/)[1];
    const invalidProof = await agent.post(`/admin/moderation/${report.reference_no}/received`)
      .type('form').send({
        _csrf: token,
        received_location: 'campus_gate_guard',
        proof_type: 'qr_code',
        proof_reference: 'LF-2099-9999',
      });
    expect(invalidProof.status).toBe(303);
    current = await reportModel.findByReference(report.reference_no);
    expect(current.office_received_at).toBeNull();

    token = await csrfFor(agent, '/admin/moderation');
    const received = await agent.post(`/admin/moderation/${report.reference_no}/received`)
      .type('form').send({
        _csrf: token,
        received_location: 'campus_gate_guard',
        proof_type: 'qr_code',
        proof_reference: report.reference_no,
      });
    expect(received.status).toBe(303);

    current = await reportModel.findByReference(report.reference_no);
    expect(current.office_received_location).toBe('campus_gate_guard');
    expect(current.office_received_by).toBe(staff.id);
    expect(current.holding_location).toBe('Campus guard at gate');
    expect(current.office_received_proof_type).toBe('qr_code');
    expect(current.office_received_proof_ref).toBe(report.reference_no);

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

    const paperReport = await createGuestReport();
    token = await csrfFor(agent, '/admin/moderation');
    const paperReceipt = await agent.post(`/admin/moderation/${paperReport.reference_no}/received`)
      .type('form').send({
        _csrf: token,
        received_location: 'lost_found_office',
        proof_type: 'paper_receipt',
        proof_reference: 'CSPC-INTAKE-2026-0088',
      });
    expect(paperReceipt.status).toBe(303);
    current = await reportModel.findByReference(paperReport.reference_no);
    expect(current.office_received_proof_type).toBe('paper_receipt');
    expect(current.office_received_proof_ref).toBe('CSPC-INTAKE-2026-0088');
  });

  it('lets Staff/Admin decide guest claims, but not their own claims or registered-report claims', async () => {
    const staff = await findUser('staff.test@cspc.edu.ph');
    const student = await findUser('student.test@cspc.edu.ph');
    const owner = await findUser('owner.test@cspc.edu.ph');
    const guestReport = await createGuestReport();
    await reportModel.recordOfficeReceipt(
      guestReport.id, 'lost_found_office', staff.id, 'qr_code', guestReport.reference_no
    );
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
    await reportModel.recordOfficeReceipt(
      ownGuestReport.id, 'campus_gate_guard', staff.id, 'paper_receipt', 'CSPC-GATE-2026-001'
    );
    const ownGuestReceipt = await reportModel.findByReference(ownGuestReport.reference_no);
    expect(ownGuestReceipt.office_received_proof_type).toBe('paper_receipt');
    expect(ownGuestReceipt.office_received_proof_ref).toBe('CSPC-GATE-2026-001');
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

  it('lets only the owner mark an active lost report returned when they find it', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const student = await findUser('student.test@cspc.edu.ph');
    const report = await createRegisteredReport(owner.id, 'lost');
    const path = `/reports/${report.reference_no}`;
    const ownerAgent = request.agent(app);
    await signIn(ownerAgent, 'owner.test@cspc.edu.ph', 'OwnerPass123!');

    const detail = await ownerAgent.get(path);
    expect(detail.status).toBe(200);
    expect(detail.text).toContain('Mark as returned');
    let token = await csrfFor(ownerAgent, path);

    const otherAgent = request.agent(app);
    await signIn(otherAgent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const otherToken = await csrfFor(otherAgent, path);
    const denied = await otherAgent.post(path + '/returned').type('form').send({ _csrf: otherToken });
    expect(denied.status).toBe(404);

    const before = await reportModel.findByReference(report.reference_no);
    const returned = await ownerAgent.post(path + '/returned').type('form').send({ _csrf: token });
    expect(returned.status).toBe(303);
    const after = await reportModel.findByReference(report.reference_no);
    expect(after.status).toBe('returned');
    expect(after.returned_to).toBe(before.reporter_name);
    const latestReports = await reportModel.latestN(50);
    expect(latestReports.some((latest) => latest.id === report.id)).toBe(false);

    const foundReport = await createRegisteredReport(owner.id);
    token = await csrfFor(ownerAgent, `/reports/${foundReport.reference_no}`);
    const invalid = await ownerAgent.post(`/reports/${foundReport.reference_no}/returned`)
      .type('form')
      .send({ _csrf: token, returned_to: student.student_no });
    expect(invalid.status).toBe(303);
    expect((await reportModel.findByReference(foundReport.reference_no)).status).toBe('open');
  });

  it('lets anonymous visitors request an in-person claim while keeping the request private and pending', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const report = await createRegisteredReport(owner.id);
    const anonymousAgent = request.agent(app);
    const allReports = await anonymousAgent.get('/reports?q=' + encodeURIComponent(report.title));
    expect(allReports.status).toBe(200);
    expect(allReports.text).toContain('all-reports-mobile swipe');
    expect(allReports.text).toContain('all-report-card__thumb');

    const detail = await anonymousAgent.get(`/reports/${report.reference_no}`);
    expect(detail.status).toBe(200);
    expect(detail.text).toContain(`/claims/guest/new?report=${report.reference_no}`);

    const form = await anonymousAgent.get(`/claims/guest/new?report=${report.reference_no}`);
    expect(form.status).toBe(200);
    expect(form.text).toContain('This request does not close the report');
    const formToken = form.text.match(/name="form_token"\s+value="([^"]+)"/);
    const csrf = form.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(formToken).toBeTruthy();
    expect(csrf).toBeTruthy();

    await new Promise((resolve) => setTimeout(resolve, 4100));
    const submitted = await anonymousAgent.post('/claims/guest').type('form').send({
      _csrf: csrf[1],
      form_token: formToken[1],
      website: '',
      report_reference: report.reference_no,
      claimant_name: 'Guest claimant',
      contact_info: 'guest.claimant@gmail.com',
      proof_text: 'I lost this item near the library and can describe what was inside.',
      distinguishing_features: 'It has a small blue mark beside the zipper and a label inside.',
    });
    expect(submitted.status).toBe(303);
    expect(submitted.headers.location).toBe(`/claims/guest/thanks?ref=${report.reference_no}`);

    const thanks = await anonymousAgent.get(submitted.headers.location);
    expect(thanks.status).toBe(200);
    expect(thanks.text).toContain('Please wait for staff to validate your request');
    expect(thanks.text).toContain('Do not visit the office yet');

    const [requests] = await pool.execute(
      'SELECT status, claimant_name, contact_info FROM guest_claim_requests WHERE report_id = ?',
      [report.id]
    );
    expect(requests).toEqual([{
      status: 'pending',
      claimant_name: 'Guest claimant',
      contact_info: 'guest.claimant@gmail.com',
    }]);
    expect((await reportModel.findByReference(report.reference_no)).status).toBe('open');
    const [staffNotifications] = await pool.execute(
      `SELECT u.role, n.is_read
         FROM notifications n
         JOIN users u ON u.id = n.user_id
        WHERE n.report_id = ? AND n.type = 'guest_claim_submitted'`,
      [report.id]
    );
    expect(staffNotifications.map((notification) => notification.role)).toEqual(
      expect.arrayContaining(['staff', 'admin'])
    );
    expect(staffNotifications.every((notification) => Number(notification.is_read) === 0)).toBe(true);

    const signedInAgent = request.agent(app);
    await signIn(signedInAgent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const signedInDetail = await signedInAgent.get(`/reports/${report.reference_no}`);
    expect(signedInDetail.status).toBe(200);
    expect(signedInDetail.text).not.toContain(`/claims/guest/new?report=${report.reference_no}`);
    expect(signedInDetail.text).toContain(`/claims/new?report=${report.reference_no}`);

    const claimForm = await signedInAgent.get(`/claims/new?report=${report.reference_no}`);
    const signedInPost = await signedInAgent.post('/claims/guest').type('form').send({
      _csrf: claimForm.text.match(/name="_csrf"\s+value="([^"]+)"/)[1],
      report_reference: report.reference_no,
    });
    expect(signedInPost.status).toBe(303);
    const [allRequests] = await pool.execute(
      'SELECT id FROM guest_claim_requests WHERE report_id = ?',
      [report.id]
    );
    expect(allRequests).toHaveLength(1);
  });

  it('requires Staff/Admin verification before closing an item and notifies the registered poster', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const claimant = await findUser('student.test@cspc.edu.ph');
    const report = await createRegisteredReport(owner.id);
    const onlineClaim = await claimModel.create({
      report_id: report.id,
      claimant_user_id: claimant.id,
      proof_text: 'I lost this item near the library and can describe what was inside.',
      distinguishing_features: 'It has a small green mark beside the zipper and a label inside.',
    });
    const guestRequestId = await guestClaimRequestModel.create({
      report_id: report.id,
      claimant_name: 'Walk-in claimant',
      proof_text: 'I lost this item near the library and can describe what was inside.',
      distinguishing_features: 'It has a small blue mark beside the zipper and a label inside.',
      submitter_ip_hash: 'b'.repeat(64),
    });

    const studentAgent = request.agent(app);
    await signIn(studentAgent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const studentCsrf = await csrfFor(studentAgent, `/reports/${report.reference_no}`);
    const unauthorized = await studentAgent.post(`/admin/staff/guest-claims/${guestRequestId}/confirm`)
      .type('form').send({
        _csrf: studentCsrf,
        identity_verified: '1',
        ownership_verified: '1',
        handover_complete: '1',
      });
    expect(unauthorized.status).toBe(404);

    const staffAgent = request.agent(app);
    await signIn(staffAgent, 'staff.test@cspc.edu.ph', 'StaffPass123!');
    const queue = await staffAgent.get('/admin/staff');
    expect(queue.status).toBe(200);
    expect(queue.text).toContain('class="staff-queue__overview"');
    expect(queue.text).toContain('class="staff-queue__section" id="walk-in-claims"');
    expect(queue.text).toContain('Walk-in handover requests');
    expect(queue.text).toContain('class="guest-claim-card"');
    expect(queue.text).toContain('guest-claim-confirm-form');
    expect(queue.text).toContain('Identity checked in person');
    const csrf = queue.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(csrf).toBeTruthy();

    const unchecked = await staffAgent.post(`/admin/staff/guest-claims/${guestRequestId}/confirm`)
      .type('form').send({ _csrf: csrf[1] });
    expect(unchecked.status).toBe(303);
    expect((await reportModel.findByReference(report.reference_no)).status).toBe('open');

    const confirmed = await staffAgent.post(`/admin/staff/guest-claims/${guestRequestId}/confirm`)
      .type('form').send({
        _csrf: csrf[1],
        identity_verified: '1',
        ownership_verified: '1',
        handover_complete: '1',
      });
    expect(confirmed.status).toBe(303);

    const updatedReport = await reportModel.findByReference(report.reference_no);
    expect(updatedReport.status).toBe('returned');
    expect(updatedReport.returned_to).toBe('Walk-in claimant');
    const latestReports = await reportModel.latestN(50);
    expect(latestReports.some((latest) => latest.id === report.id)).toBe(false);
    const recentlyReturned = await reportModel.latestReturned(50);
    expect(recentlyReturned.some((returned) => returned.id === report.id)).toBe(true);
    const [[guestRequest]] = await pool.execute(
      'SELECT status FROM guest_claim_requests WHERE id = ?',
      [guestRequestId]
    );
    expect(guestRequest.status).toBe('approved');
    expect((await claimModel.findById(onlineClaim.id)).status).toBe('rejected');

    const [posterNotifications] = await pool.execute(
      `SELECT type, body FROM notifications
        WHERE user_id = ? AND report_id = ? AND type = 'status_changed'`,
      [owner.id, report.id]
    );
    expect(posterNotifications).toHaveLength(1);
    expect(posterNotifications[0].body).toContain('Walk-in claimant');

    const [claimantNotifications] = await pool.execute(
      `SELECT id FROM notifications
        WHERE user_id = ? AND report_id = ? AND type = 'claim_decided'`,
      [claimant.id, report.id]
    );
    expect(claimantNotifications).toHaveLength(1);
  });

  it('keeps lost-item hand-ins private until staff verifies the physical item and receipt', async () => {
    const owner = await findUser('owner.test@cspc.edu.ph');
    const staff = await findUser('staff.test@cspc.edu.ph');
    const report = await createRegisteredReport(owner.id, 'lost');
    const finderAgent = request.agent(app);
    const scanPage = await finderAgent.get('/qr/' + encodeURIComponent(report.reference_no));
    expect(scanPage.status).toBe(200);
    expect(scanPage.text).toContain('>2</span>Where and when did you find it?');
    expect(scanPage.text).toContain('>3</span>Hand in the item');
    expect(scanPage.text).toContain('>4</span>How can Staff/Admin reach you?');
    const formToken = scanPage.text.match(/name="form_token"\s+value="([^"]+)"/);
    const csrf = scanPage.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(formToken).toBeTruthy();
    expect(csrf).toBeTruthy();

    await new Promise((resolve) => setTimeout(resolve, 4100));
    const submitted = await finderAgent.post(`/qr/${encodeURIComponent(report.reference_no)}/found`)
      .type('form')
      .send({
        _csrf: csrf[1],
        form_token: formToken[1],
        website: '',
        found_location: 'Main Library, second floor',
        found_on: new Date().toISOString().slice(0, 10),
        finder_name: 'Guest Finder',
        contact_info: 'finder@example.test',
      });
    expect(submitted.status).toBe(303);
    expect(submitted.headers.location).toContain('/qr/recovery/thanks?ref=');

    const receipt = await finderAgent.get(submitted.headers.location);
    expect(receipt.status).toBe(200);
    expect(receipt.text).toContain(report.reference_no);
    expect(receipt.text).not.toContain('finder@example.test');
    const [[recovery]] = await pool.execute(
      'SELECT id, status FROM guest_recoveries WHERE report_id = ?',
      [report.id]
    );
    expect(recovery.status).toBe('pending');
    let [ownerNotifications] = await pool.execute(
      `SELECT id FROM notifications
        WHERE user_id = ? AND report_id = ? AND type = 'guest_recovery'`,
      [owner.id, report.id]
    );
    expect(ownerNotifications).toHaveLength(0);

    const studentAgent = request.agent(app);
    await signIn(studentAgent, 'student.test@cspc.edu.ph', 'StudentPass123!');
    const studentCsrf = await csrfFor(studentAgent, `/reports/${report.reference_no}`);
    const unauthorized = await studentAgent.post(`/admin/staff/lost-recoveries/${recovery.id}/receive`)
      .type('form')
      .send({
        _csrf: studentCsrf,
        physical_item_received: '1',
        item_matches_report: '1',
        received_location: 'lost_found_office',
        proof_type: 'paper_receipt',
        proof_reference: report.reference_no,
      });
    expect(unauthorized.status).toBe(404);
    const [[stillPending]] = await pool.execute(
      'SELECT status FROM guest_recoveries WHERE id = ?',
      [recovery.id]
    );
    expect(stillPending.status).toBe('pending');

    const staffAgent = request.agent(app);
    await signIn(staffAgent, 'staff.test@cspc.edu.ph', 'StaffPass123!');
    let queue = await staffAgent.get('/admin/staff');
    expect(queue.status).toBe(200);
    expect(queue.text).toContain('Guest hand-ins for lost reports');
    expect(queue.text).toContain('finder@example.test');
    const queueCsrf = queue.text.match(/name="_csrf"\s+value="([^"]+)"/);
    expect(queueCsrf).toBeTruthy();
    const invalidReceipt = await staffAgent.post(`/admin/staff/lost-recoveries/${recovery.id}/receive`)
      .type('form')
      .send({
        _csrf: queueCsrf[1],
        physical_item_received: '1',
        item_matches_report: '1',
        received_location: 'lost_found_office',
        proof_type: 'paper_receipt',
        proof_reference: 'CSPC-INTAKE-0000',
      });
    expect(invalidReceipt.status).toBe(303);
    expect((await pool.execute(
      'SELECT status FROM guest_recoveries WHERE id = ?',
      [recovery.id]
    ))[0][0].status).toBe('pending');

    queue = await staffAgent.get('/admin/staff');
    const freshCsrf = queue.text.match(/name="_csrf"\s+value="([^"]+)"/);
    const confirmed = await staffAgent.post(`/admin/staff/lost-recoveries/${recovery.id}/receive`)
      .type('form')
      .send({
        _csrf: freshCsrf[1],
        physical_item_received: '1',
        item_matches_report: '1',
        received_location: 'campus_gate_guard',
        proof_type: 'paper_receipt',
        proof_reference: report.reference_no,
      });
    expect(confirmed.status).toBe(303);

    const [[received]] = await pool.execute(
      `SELECT status, office_received_location, office_received_by, office_received_proof_type,
              office_received_proof_ref
         FROM guest_recoveries WHERE id = ?`,
      [recovery.id]
    );
    expect(received).toMatchObject({
      status: 'received',
      office_received_location: 'campus_gate_guard',
      office_received_by: staff.id,
      office_received_proof_type: 'paper_receipt',
      office_received_proof_ref: report.reference_no,
    });
    [ownerNotifications] = await pool.execute(
      `SELECT body FROM notifications
        WHERE user_id = ? AND report_id = ? AND type = 'guest_recovery'`,
      [owner.id, report.id]
    );
    expect(ownerNotifications).toHaveLength(1);
    expect(ownerNotifications[0].body).toContain('Campus guard at gate');
    expect(ownerNotifications[0].body).not.toContain('finder@example.test');
    expect((await reportModel.findByReference(report.reference_no)).status).toBe('open');
  });
});
