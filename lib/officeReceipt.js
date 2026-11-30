const LOCATIONS = Object.freeze({
  lost_found_office: 'CSPC Lost and Found Office',
  campus_gate_guard: 'Campus guard at gate',
});

function labelFor(location) {
  return Object.prototype.hasOwnProperty.call(LOCATIONS, location)
    ? LOCATIONS[location]
    : null;
}

module.exports = { LOCATIONS, labelFor };
