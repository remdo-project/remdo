/** Mirrors DOCUMENT_TITLE_MAX_LENGTH in backend/documents/models.py. */
export const DOCUMENT_TITLE_MAX_LENGTH = 500;

export interface UserDocument {
  deletable?: boolean;
  id: string;
  title: string;
}
