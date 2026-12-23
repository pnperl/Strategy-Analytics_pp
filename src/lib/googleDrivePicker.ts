import { GoogleAuthProvider, onAuthStateChanged, signInWithPopup, type User } from 'firebase/auth';
import { auth } from './firebase';
import type { DriveParquetRef } from './goldenGooseTypes';

// Exact minimal scopes required by Google Picker + reading user-selected Drive files
export const DRIVE_PICKER_SCOPES = [
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/drive.metadata.readonly',
] as const;

const driveProvider = new GoogleAuthProvider();
for (const scope of DRIVE_PICKER_SCOPES) {
  driveProvider.addScope(scope);
}

// In-memory token cache ONLY — never stored in localStorage or sessionStorage.
let cachedDriveAccessToken: string | null = null;
let isSigningIn = false;
let pickerScriptPromise: Promise<void> | null = null;

declare global {
  interface Window {
    gapi?: {
      load: (name: string, opts: { callback: () => void; onerror?: () => void }) => void;
    };
    google?: {
      picker?: {
        Action: { PICKED: string; CANCEL: string };
        ViewId: { DOCS: string };
        DocsView: new (viewId?: string) => {
          setIncludeFolders: (v: boolean) => unknown;
          setSelectFolderEnabled: (v: boolean) => unknown;
          setQuery: (q: string) => unknown;
          setMimeTypes: (m: string) => unknown;
        };
        PickerBuilder: new () => {
          addView: (view: unknown) => unknown;
          setOAuthToken: (token: string) => unknown;
          setCallback: (cb: (data: GooglePickerResponse) => void) => unknown;
          setOrigin: (origin: string) => unknown;
          setTitle: (title: string) => unknown;
          build: () => { setVisible: (visible: boolean) => void };
        };
      };
    };
  }
}

interface GooglePickerDoc {
  id: string;
  name: string;
  mimeType: string;
  sizeBytes?: number;
  lastEditedUtc?: number;
  parentId?: string;
}

interface GooglePickerResponse {
  action: string;
  docs?: GooglePickerDoc[];
}

export function initDriveAuthListener(
  onUpdate: (state: { user: User | null; hasDriveToken: boolean }) => void
): () => void {
  return onAuthStateChanged(auth, (user) => {
    if (!user) {
      cachedDriveAccessToken = null;
      onUpdate({ user: null, hasDriveToken: false });
      return;
    }
    if (cachedDriveAccessToken) {
      onUpdate({ user, hasDriveToken: true });
    } else if (!isSigningIn) {
      onUpdate({ user, hasDriveToken: false });
    }
  });
}

export function getCachedDriveToken(): string | null {
  return cachedDriveAccessToken;
}

export function clearCachedDriveToken(): void {
  cachedDriveAccessToken = null;
}

export async function signInForDriveAccess(): Promise<{ user: User; accessToken: string }> {
  isSigningIn = true;
  try {
    const result = await signInWithPopup(auth, driveProvider);
    const credential = GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error('Could not obtain Google Drive access token. Please allow pop-ups and try again.');
    }
    cachedDriveAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedDriveAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export async function signOutDriveUser(): Promise<void> {
  cachedDriveAccessToken = null;
  await auth.signOut();
}

function loadGooglePickerApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.reject(new Error('Browser required for Google Picker'));
  if (window.google?.picker) return Promise.resolve();
  if (pickerScriptPromise) return pickerScriptPromise;

  pickerScriptPromise = new Promise<void>((resolve, reject) => {
    const loadPickerModule = () => {
      if (!window.gapi?.load) {
        pickerScriptPromise = null;
        reject(new Error('Google API loader unavailable.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          pickerScriptPromise = null;
          reject(new Error('Failed to load Google Picker module.'));
        },
      });
    };

    const existing = document.querySelector('script[src="https://apis.google.com/js/api.js"]');
    if (existing) {
      if (window.gapi) {
        loadPickerModule();
      } else {
        existing.addEventListener('load', loadPickerModule, { once: true });
        existing.addEventListener('error', () => {
          pickerScriptPromise = null;
          reject(new Error('Failed to load Google API script.'));
        }, { once: true });
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = loadPickerModule;
    script.onerror = () => {
      pickerScriptPromise = null;
      reject(new Error('Failed to load Google API script.'));
    };
    document.head.appendChild(script);
  });

  return pickerScriptPromise;
}

/**
 * Resolves a human-readable Drive folder path for a selected file ID.
 */
async function resolveDrivePath(fileId: string, fileName: string, accessToken: string): Promise<string> {
  try {
    const parts: string[] = [fileName];
    let currentId: string | undefined = fileId;
    for (let depth = 0; depth < 6 && currentId; depth++) {
      const resp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(currentId)}?fields=id,name,parents`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!resp.ok) break;
      const meta = (await resp.json()) as { parents?: string[] };
      const parentId = meta.parents?.[0];
      if (!parentId) break;
      const pResp = await fetch(
        `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(parentId)}?fields=id,name,parents`,
        { headers: { Authorization: `Bearer ${accessToken}` } }
      );
      if (!pResp.ok) break;
      const pMeta = (await pResp.json()) as { id?: string; name?: string; parents?: string[] };
      if (!pMeta.name || pMeta.name === 'My Drive') {
        parts.unshift('My Drive');
        break;
      }
      parts.unshift(pMeta.name);
      currentId = pMeta.parents?.[0] ? parentId : undefined;
    }
    if (parts[0] !== 'My Drive') parts.unshift('My Drive');
    return parts.join('/');
  } catch {
    return `My Drive/${fileName}`;
  }
}

/**
 * Opens Google Picker (NO developer key, iframe-safe origin) so the user can select
 * a historical Parquet (or CSV/JSON) file from Google Drive.
 */
export async function openDriveParquetPicker(accessToken: string): Promise<DriveParquetRef | null> {
  await loadGooglePickerApi();
  const pickerLib = window.google?.picker;
  if (!pickerLib) throw new Error('Google Picker library failed to initialize.');

  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  const picked = await new Promise<GooglePickerDoc | null>((resolve) => {
    const view = new pickerLib.DocsView(pickerLib.ViewId.DOCS);
    view.setIncludeFolders(true);
    view.setSelectFolderEnabled(false);

    const builder = new pickerLib.PickerBuilder();
    builder.addView(view);
    builder.setOAuthToken(accessToken);
    builder.setOrigin(pickerOrigin);
    builder.setTitle('Select Historical Option Parquet / CSV / JSON File');
    builder.setCallback((data: GooglePickerResponse) => {
      if (data.action === pickerLib.Action.PICKED && data.docs?.[0]) {
        resolve(data.docs[0]);
      } else if (data.action === pickerLib.Action.CANCEL) {
        resolve(null);
      }
    });
    const picker = builder.build();
    picker.setVisible(true);
  });

  if (!picked) return null;

  const drivePath = await resolveDrivePath(picked.id, picked.name, accessToken);
  return {
    fileId: picked.id,
    fileName: picked.name,
    drivePath,
    mimeType: picked.mimeType || 'application/octet-stream',
    sizeBytes: picked.sizeBytes ?? null,
    modifiedTime: picked.lastEditedUtc ? new Date(picked.lastEditedUtc).toISOString() : null,
    savedAt: new Date().toISOString(),
  };
}

export async function downloadDriveFileBytes(
  fileId: string,
  accessToken: string
): Promise<{ buffer: ArrayBuffer; status: number }> {
  const resp = await fetch(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`,
    { headers: { Authorization: `Bearer ${accessToken}` } }
  );
  if (resp.status === 401) {
    cachedDriveAccessToken = null;
    const err = new Error('Google Drive session expired. Please sign in again.');
    (err as { status?: number }).status = 401;
    throw err;
  }
  if (!resp.ok) {
    throw new Error(`Failed to download Drive file (HTTP ${resp.status}).`);
  }
  return { buffer: await resp.arrayBuffer(), status: resp.status };
}

/**
 * Parses a Parquet ArrayBuffer in the browser using hyparquet + hyparquet-compressors.
 * Returns an array of row objects.
 */
export async function parseParquetBuffer(buffer: ArrayBuffer): Promise<Record<string, unknown>[]> {
  const [{ parquetReadObjects }, { compressors }] = await Promise.all([
    import('hyparquet'),
    import('hyparquet-compressors'),
  ]);
  const rows = await parquetReadObjects({
    file: buffer,
    compressors,
  });
  return Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
}
