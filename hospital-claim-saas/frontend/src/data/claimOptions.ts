import { demoStaffAccounts, type StaffAccount } from "./demoStaff";
import type { ClaimCase } from "../types";

export const sampleDiagnoses = [
  "Acute Appendicitis",
  "Dengue Fever",
  "Fracture Right Femur",
  "Cholelithiasis (Gallstones)",
  "Viral Pneumonia",
  "Cataract (Right Eye)",
  "Acute Gastroenteritis",
];

export const wardDepartmentPresets = [
  "General Ward",
  "Semi-Private",
  "Deluxe / Private",
  "ICU",
  "General Surgery",
  "Orthopaedics",
  "Cardiology",
  "Medicine",
];

export const idProofTypes = ["Aadhaar Card", "PAN Card", "Passport", "Voter ID", "Driving Licence"];

export function uniqueOptions(values: Array<string | undefined>): string[] {
  const distinct = new Map<string, string>();
  for (const value of values) {
    const trimmed = value?.trim();
    if (trimmed && !distinct.has(trimmed.toLocaleLowerCase())) {
      distinct.set(trimmed.toLocaleLowerCase(), trimmed);
    }
  }
  return [...distinct.values()];
}

/** Insurers and TPAs recorded on earlier claims. The names of hospital staff are not companies, so they are left out. */
export function getPayerOptions(staff: StaffAccount[], claims: ClaimCase[]): string[] {
  const people = new Set([...staff, ...demoStaffAccounts].map((account) => account.name.trim().toLocaleLowerCase()));
  return uniqueOptions(claims.flatMap((claim) => [
    claim.policy.insurer,
    claim.stageData?.register?.insurerName,
    claim.stageData?.assessVerify?.insurerName,
    claim.policy.tpa,
    claim.stageData?.register?.tpaName,
    claim.stageData?.assessVerify?.tpaName,
  ])).filter((name) => !people.has(name.toLocaleLowerCase()));
}

export function getDiagnosisOptions(claims: ClaimCase[]): string[] {
  return uniqueOptions([
    ...sampleDiagnoses,
    ...claims.flatMap((claim) => [
      claim.encounter.diagnosis,
      claim.stageData?.assessVerify?.diagnosis,
      claim.stageData?.preAuthorize?.diagnosis,
      claim.stageData?.treatMonitor?.diagnosis,
      claim.stageData?.discharge?.diagnosis,
    ]),
  ]);
}

export function getWardDepartmentOptions(activeStaff: StaffAccount[]): string[] {
  return uniqueOptions([
    ...wardDepartmentPresets,
    ...activeStaff
      .filter((staffUser) => staffUser.status === "ACTIVE" && staffUser.isActive)
      .map((staffUser) => staffUser.department),
  ]);
}
