// Filtered read helpers for the two prompt-facing sources outside recall/reflect: Core memory pages and user documents.
import { HindsightHttpError, type HindsightClient, type HindsightRequestOptions } from "./http-client.ts";
import type { SuppressedPolicy } from "./suppressed.ts";
import type { DocumentResponse, PageResponse } from "./types.ts";

export interface FilteredPage extends PageResponse {
  filtered: boolean;
}

export async function readCorePage(
  client: Pick<HindsightClient, "getPage">,
  suppressed: SuppressedPolicy,
  bank: string,
  pageId: string,
  options?: HindsightRequestOptions,
): Promise<FilteredPage | null> {
  try {
    const page = await client.getPage(bank, pageId, options);
    const filtered = suppressed.filterPage(page);
    const cleanName = suppressed.filterText(page.name);
    return { ...filtered, name: cleanName, filtered: JSON.stringify(filtered) !== JSON.stringify(page) || cleanName !== page.name };
  } catch (error) {
    if (error instanceof HindsightHttpError && error.status === 404) return null;
    throw error;
  }
}

export async function readUserDocument(
  client: Pick<HindsightClient, "getDocument">,
  suppressed: SuppressedPolicy,
  bank: string,
  documentId: string,
  options?: HindsightRequestOptions,
): Promise<(DocumentResponse & { filtered: boolean }) | null> {
  try {
    const document = await client.getDocument(bank, documentId, options);
    const original = document.original_text;
    const clean = typeof original === "string" ? suppressed.filterText(original) : original;
    return { ...document, ...(clean !== undefined ? { original_text: clean } : {}), filtered: clean !== original };
  } catch (error) {
    if (error instanceof HindsightHttpError && error.status === 404) return null;
    throw error;
  }
}
