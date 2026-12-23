/** The Google Drive operations the app needs. Only files this app creates are visible to it. */
import { Readable } from "stream";
import { auth, drive } from "@googleapis/drive";
import { env } from "../../config/env";

// drive.file limits the app to its own files, so it cannot read anything else in the account.
export const driveScopes = ["https://www.googleapis.com/auth/drive.file"];

export const defaultFolderName = "Pulse Track Documents";

export interface DriveUpload {
  /** Sub-folder of the app's folder, one per patient journey. */
  folder: string;
  name: string;
  mimeType: string;
  content: Buffer;
}

export interface DriveCopy {
  id: string;
  link?: string;
  /** Checksum Drive calculated for what it received. */
  md5?: string;
}

/** Kept small so that tests can supply a stand-in drive. */
export interface DriveGateway {
  upload(file: DriveUpload): Promise<DriveCopy>;
  /** Null when the file is no longer in Drive. */
  download(id: string): Promise<Buffer | null>;
  trash(id: string): Promise<void>;
  /** The connected Google account's email address, when Drive tells us. */
  accountEmail?(): Promise<string | null>;
}

export class DriveNotConfiguredError extends Error {
  constructor() {
    super("Google Drive is not configured. Fill in the GOOGLE_DRIVE_ settings in the backend environment.");
    this.name = "DriveNotConfiguredError";
  }
}

export class DriveError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DriveError";
  }
}

/** The Gmail OAuth client is reused when Drive has none of its own. */
const clientId = (): string => env.GOOGLE_DRIVE_CLIENT_ID || env.GMAIL_CLIENT_ID;
const clientSecret = (): string => env.GOOGLE_DRIVE_CLIENT_ID ? env.GOOGLE_DRIVE_CLIENT_SECRET : env.GMAIL_CLIENT_SECRET;

let override: DriveGateway | null = null;
let cached: DriveGateway | null = null;

export function setDriveGateway(gateway: DriveGateway | null): void {
  override = gateway;
}

export function isDriveConfigured(): boolean {
  return override !== null || Boolean(clientId() && clientSecret() && env.GOOGLE_DRIVE_REFRESH_TOKEN);
}

export function canStartDriveConsent(): boolean {
  return Boolean(clientId() && clientSecret() && env.GOOGLE_DRIVE_REDIRECT_URI);
}

export function driveOauthClient() {
  return new auth.OAuth2(clientId(), clientSecret(), env.GOOGLE_DRIVE_REDIRECT_URI || undefined);
}

export function driveGateway(): DriveGateway {
  if (override) return override;
  if (!isDriveConfigured()) throw new DriveNotConfiguredError();
  if (!cached) cached = googleGateway();
  return cached;
}

const isMissing = (error: unknown): boolean => (error as { code?: number | string; status?: number }).status === 404 ||
  String((error as { code?: number | string }).code) === "404";

const quoted = (value: string): string => value.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

/** How long one Drive request may take. A large scan on a slow connection needs the longest. */
export const driveTimeoutMs = 60000;

/** Notes which part of a Drive call failed, for the log. */
async function step<T>(name: string, work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error && typeof error === "object" && !("driveStep" in error)) Object.assign(error, { driveStep: name });
    throw error;
  }
}

function googleGateway(): DriveGateway {
  const credentials = driveOauthClient();
  credentials.setCredentials({ refresh_token: env.GOOGLE_DRIVE_REFRESH_TOKEN });
  const api = drive({ version: "v3", auth: credentials, timeout: driveTimeoutMs });
  const folderType = "application/vnd.google-apps.folder";
  const folders = new Map<string, Promise<string>>();

  async function findOrCreate(key: string, name: string, parent?: string): Promise<string> {
    const { data } = await api.files.list({
      q: `mimeType = '${folderType}' and trashed = false and appProperties has { key='pulseTrack' and value='${quoted(key)}' }`,
      orderBy: "createdTime",
      pageSize: 1,
      fields: "files(id)",
    });
    const existing = data.files?.[0]?.id;
    if (existing) return existing;
    const created = await api.files.create({
      requestBody: { name, mimeType: folderType, appProperties: { pulseTrack: key }, ...(parent ? { parents: [parent] } : {}) },
      fields: "id",
    });
    return created.data.id!;
  }

  function folder(key: string, name: string, parent?: string): Promise<string> {
    let pending = folders.get(key);
    if (!pending) {
      pending = findOrCreate(key, name, parent).catch((error: unknown) => {
        folders.delete(key);
        throw error;
      });
      folders.set(key, pending);
    }
    return pending;
  }

  // The account rarely changes, so it is asked for once; a failure is retried a minute later.
  let account: { email: string | null; until: number } | null = null;
  async function accountEmail(): Promise<string | null> {
    if (account && Date.now() < account.until) return account.email;
    try {
      const { data } = await api.about.get({ fields: "user(emailAddress)" }, { timeout: 5000 });
      const email = data.user?.emailAddress?.trim().toLowerCase() || null;
      account = { email, until: Date.now() + 6 * 60 * 60 * 1000 };
    } catch (error) {
      // Only the status is logged: Google's error objects carry the credentials.
      const status = (error as { status?: number; code?: number | string }).status ?? (error as { code?: number | string }).code;
      console.warn(`The Google Drive account could not be read${status ? ` (status ${status})` : ""}`);
      account = { email: null, until: Date.now() + 60 * 1000 };
    }
    return account.email;
  }

  async function create(file: DriveUpload): Promise<DriveCopy> {
    const root = await step("finding the Drive folder", () => folder("root", env.GOOGLE_DRIVE_FOLDER_NAME || defaultFolderName));
    const parent = await step("finding the patient's Drive folder", () => folder(file.folder, file.folder, root));
    const { data } = await step("uploading the file", () => api.files.create({
      requestBody: { name: file.name, parents: [parent] },
      media: { mimeType: file.mimeType, body: Readable.from(file.content) },
      fields: "id, webViewLink, md5Checksum",
    }));
    return { id: data.id!, link: data.webViewLink ?? undefined, md5: data.md5Checksum ?? undefined };
  }

  return {
    async upload(file) {
      try {
        return await create(file);
      } catch (error) {
        if (!isMissing(error)) throw error;
        // A folder was deleted in Drive since it was last used.
        folders.clear();
        return create(file);
      }
    },
    async download(id) {
      try {
        const metadata = await api.files.get({ fileId: id, fields: "trashed" });
        if (metadata.data.trashed) return null;
        const { data } = await api.files.get({ fileId: id, alt: "media" }, { responseType: "arraybuffer" });
        return Buffer.from(data as unknown as ArrayBuffer);
      } catch (error) {
        if (isMissing(error)) return null;
        throw error;
      }
    },
    async trash(id) {
      await api.files.update({ fileId: id, requestBody: { trashed: true } });
    },
    accountEmail,
  };
}
