/** The Mailbox screen: a read-only view of the mail the app has stored. Nothing here syncs, files or sends. */
import type { NextFunction, Request, Response } from "express";
import { listTenantClaims } from "../../repositories/claim.repository";
import { findEmail, listMailbox, markEmailReviewed, markMailboxSeen, unseenMail } from "../../repositories/email.repository";
import { listFiles } from "../../repositories/journey.repository";
import { listTenantPatients } from "../../repositories/patient.repository";
import { isId } from "../../repositories/shared";
import type { AuthenticatedUser } from "../../middleware/auth.middleware";
import { UserRole } from "../../types/workflow.types";
import { driveAccess } from "../drive/drive.access";
import { claimNumber } from "../journeys/journey.service";
import { mailGateway } from "./gmail.client";
import { isClinicalMail } from "./gmail.clinical";
import { maskIds } from "./gmail.compose";

/** Anyone outside the insurance desk and Admin gets the clinical view, in the Mailbox and in the Overview queue alike. */
export const clinicalView = (user: AuthenticatedUser): boolean => user.role !== UserRole.ADMIN && user.role !== UserRole.TPA_DESK;

/** Whether this person may see an email: the same rule for the Mailbox, its counts and the Overview queue. */
export const canSeeEmail = (user: AuthenticatedUser, email: Parameters<typeof isClinicalMail>[0]): boolean =>
  !clinicalView(user) || isClinicalMail(email);

/**
 * Keeps the Clinical Team away from a waiting email it is not shown, such as a patient's registration documents.
 * Answers as if the email were not waiting, so that nothing about it is given away.
 */
export async function clinicalMailOnly(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    if (clinicalView(req.user!)) {
      const id = String(req.params.id);
      const email = isId(id) ? await findEmail(id, req.user!.hospitalId) : null;
      if (email && !isClinicalMail(email)) {
        res.status(404).json({ code: "NOT_WAITING", message: "That message is no longer waiting." });
        return;
      }
    }
    next();
  } catch (error) {
    next(error);
  }
}

export async function mailbox(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const hospitalId = req.user!.hospitalId;
    const direction = req.query.direction === "OUTBOUND" ? "OUTBOUND" : "INBOUND";
    const clinical = clinicalView(req.user!);
    const [stored, claims, patients] = await Promise.all([
      listMailbox(hospitalId, req.user!.userId, direction, clinical),
      listTenantClaims(hospitalId),
      listTenantPatients(hospitalId),
    ]);
    const emails = clinical ? stored.filter(isClinicalMail) : stored;
    const files = await listFiles([...new Set(emails.map((email) => email.journeyId).filter((id): id is string => Boolean(id)))]);
    const claimById = new Map(claims.map((claim) => [claim._id, claim]));
    const patientById = new Map(patients.map((patient) => [patient._id, patient]));
    const drive = driveAccess(req.user!).allowed;

    res.json(emails.map(({ journeyClaimId, journeyPatientId, dismissed, reviewedAt, attachments, ...email }) => {
      const claim = journeyClaimId ? claimById.get(journeyClaimId) : undefined;
      const patient = journeyPatientId ? patientById.get(journeyPatientId) : undefined;
      const uhid = claim?.patient.patientId ?? patient?.uhid;
      const journeyFiles = files.filter((file) => file.journeyId === email.journeyId);
      // A received attachment is the document made from it. A sent one is the document of the same name and size.
      const used = new Set<string>();
      const copyOf = (name: string, size: number) => {
        const found = journeyFiles.find((file) => !used.has(file._id) && file.stored && (direction === "INBOUND"
          ? file.emailMessageId === email._id && file.originalName === name
          : file.size === size && maskIds(file.originalName, uhid) === name));
        if (found) used.add(found._id);
        return found;
      };
      return {
        ...email,
        status: direction === "OUTBOUND" ? "SENT" : email.journeyId ? "MATCHED" : dismissed ? "DISMISSED" : reviewedAt ? "REVIEWED" : "WAITING",
        claimId: claim?._id ?? null,
        claimNumber: claim ? claimNumber(claim) : null,
        patientName: claim?.patient.name ?? patient?.fullName ?? null,
        attachments: attachments.map((attachment) => {
          const copy = copyOf(attachment.name, attachment.size);
          // A document held in Drive is shown only to accounts that may open the Drive.
          const open = copy && (!copy.driveFileId || drive) ? copy : undefined;
          return {
            ...attachment,
            fileId: open?._id ?? null,
            kind: copy?.kind ?? null,
            driveLink: open?.driveLink ?? null,
            locked: Boolean(copy && !open),
          };
        }),
      };
    }));
  } catch (error) {
    next(error);
  }
}

/** Opening a waiting received email marks it reviewed for everyone. Who may see it is checked by clinicalMailOnly. */
export async function mailboxReviewed(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const id = String(req.params.id);
    if (!isId(id) || !await markEmailReviewed(id, req.user!.hospitalId)) {
      res.status(404).json({ message: "That email was not found" });
      return;
    }
    res.status(204).end();
  } catch (error) {
    next(error);
  }
}

/** How many emails this person can see in each tab of the Mailbox and has not yet seen there. */
export async function mailboxUnseen(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emails = (await unseenMail(req.user!.hospitalId, req.user!.userId, clinicalView(req.user!)))
      .filter((email) => canSeeEmail(req.user!, email));
    const received = emails.filter((email) => email.direction === "INBOUND").length;
    const sent = emails.length - received;
    res.json({ count: received + sent, received, sent });
  } catch (error) {
    next(error);
  }
}

/** Looking at a tab of the Mailbox counts its mail as seen by this person; without a direction, both tabs. */
export async function mailboxSeen(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const given = req.body?.direction;
    if (given !== undefined && given !== "INBOUND" && given !== "OUTBOUND") {
      res.status(400).json({ message: "The direction must be INBOUND or OUTBOUND" });
      return;
    }
    await markMailboxSeen(req.user!.userId, given);
    // Answers with what is left new, such as the other tab's mail.
    await mailboxUnseen(req, res, next);
  } catch (error) {
    next(error);
  }
}

/** For an attachment with no copy on a journey, such as one on a message still waiting: read from the mailbox. */
export async function mailboxAttachment(req: Request, res: Response, next: NextFunction): Promise<void> {
  try {
    const emailId = String(req.params.id);
    const index = Number(req.params.index);
    const email = isId(emailId) ? await findEmail(emailId, req.user!.hospitalId) : null;
    const wanted = email && Number.isInteger(index) && index >= 0 ? email.attachments[index] : undefined;
    if (!email || !wanted || wanted.skipped || (clinicalView(req.user!) && !isClinicalMail(email))) {
      res.status(404).json({ message: "That attachment cannot be read" });
      return;
    }
    const gateway = mailGateway();
    const message = await gateway.message(email.gmailId);
    const same = message.attachments.filter((item) => item.name === wanted.name);
    const found = same.length === 1 ? same[0] : message.attachments[index];
    if (!found) {
      res.status(404).json({ message: "That attachment is no longer in the mailbox" });
      return;
    }
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "private, no-store");
    res.setHeader("Content-Disposition", "attachment");
    res.type(wanted.mimeType || "application/octet-stream").send(await gateway.attachment(email.gmailId, found.attachmentId));
  } catch (error) {
    next(error);
  }
}
