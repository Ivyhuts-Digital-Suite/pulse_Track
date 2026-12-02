import { getStaffDisplayName, isDemoStaffAccount, type StaffAccount } from "./demoStaff";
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

export function getTpaOptions(activeStaff: StaffAccount[], claims: ClaimCase[]): string[] {
  return uniqueOptions([
    ...activeStaff
      .filter((staffUser) => staffUser.role === "TPA_DESK" && staffUser.status === "ACTIVE" && staffUser.isActive)
      .map((staffUser) => staffUser.name),
    ...claims.flatMap((claim) => [
      claim.policy.tpa,
      claim.stageData?.register?.tpaName,
      claim.stageData?.assessVerify?.tpaName,
    ]),
  ]);
}

export function getTpaOptionLabels(activeStaff: StaffAccount[]): ReadonlyMap<string, string> {
  return new Map(
    activeStaff
      .filter((staffUser) => staffUser.role === "TPA_DESK" && staffUser.status === "ACTIVE" && staffUser.isActive && isDemoStaffAccount(staffUser))
      .map((staffUser) => [staffUser.name, getStaffDisplayName(staffUser)]),
  );
}

export function getInsurerOptions(claims: ClaimCase[]): string[] {
  return uniqueOptions(claims.flatMap((claim) => [
    claim.policy.insurer,
    claim.stageData?.register?.insurerName,
    claim.stageData?.assessVerify?.insurerName,
  ]));
}

export function getPayerOptions(activeStaff: StaffAccount[], claims: ClaimCase[]): string[] {
  return uniqueOptions([
    ...getInsurerOptions(claims),
    ...getTpaOptions(activeStaff, claims),
  ]);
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
