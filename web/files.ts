export const MAX_FILE = 2_000_000;

export type FileResult = { html: string } | { error: string };

const HTML_NAME = /\.(html?|xhtml|txt)$/i;

/** Reads an HTML file the user picked or dropped. Nothing leaves the browser. */
export async function readHtmlFile(file: Pick<File, 'name' | 'type' | 'size' | 'text'>): Promise<FileResult> {
  const looksRight = HTML_NAME.test(file.name) || file.type === 'text/html' || file.type === 'application/xhtml+xml' || file.type === 'text/plain';
  if (!looksRight) return { error: `${file.name} does not look like an HTML file. Use a file that ends in .html or .htm.` };
  if (file.size > MAX_FILE) return { error: `${file.name} is over 2 MB. Save the part around your element and open that.` };
  const html = await file.text();
  if (!html.trim()) return { error: `${file.name} is empty.` };
  if (html.includes('\u0000')) return { error: `${file.name} is not a text file.` };
  return { html };
}

/** The first file of a drag, or null when something else is being dragged (text, a link). */
export function draggedFile(data: Pick<DataTransfer, 'files'> | null): File | null {
  return data?.files?.[0] ?? null;
}
