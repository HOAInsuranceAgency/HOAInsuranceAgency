export interface DocumentUploadLink {
  version: number;
  portal: { id: string; url: string | null; expiresAt: string; expired: boolean; revoked: boolean; full: boolean } | null;
}
