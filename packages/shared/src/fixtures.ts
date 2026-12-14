import type { IntakeAnswers } from './types';

/** Intake answers for the Walker Solar test proposal (Juniata County, PA). Used by tests and the seed script. */
export const walkerIntake: IntakeAnswers = {
  proposalType: 'FP',
  proposalDueDate: '2026-03-17',
  projectName: 'Walker Solar Project',
  siteType: 'PV',
  mwRating: 80,
  projectOwner: 'MN8 Energy',
  opportunityOwner: 'Hanwha Q CELLS EPC USA',
  siteLocation: 'Juniata County, PA',
  interconnectionUtility: 'PJM',
  hmiPreference: 'Ignition',
  pvInverterModel: 'Power Electronics FS4200',
  pvFneCount: 18,
  bessFneCount: 0,
  trackerType: 'Single axis',
  trackerMakeModel: 'PVH Axone',
  redundancyRequired: 'No',
  avr: 'Yes',
  apo: 'Yes',
  agc: 'No',
  ads: 'No',
  nercCip: 'No',
  metStationCount: 2,
};
