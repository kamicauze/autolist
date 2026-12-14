export const MAX_IMPORT_ROWS = 200;
export const MAX_CSV_BYTES = 500_000;

export function readCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;

  function endCell() {
    row.push(value.trim());
    value = "";
    closed = false;
  }

  function endRow() {
    endCell();
    if (row.some(Boolean)) rows.push(row);
    row = [];
    if (rows.length > MAX_IMPORT_ROWS + 1) throw new Error(`Upload up to ${MAX_IMPORT_ROWS} cars at a time.`);
  }

  const input = text.replace(/^\uFEFF/, "");
  for (let index = 0; index < input.length; index += 1) {
    const character = input[index];
    if (quoted) {
      if (character !== '"') value += character;
      else if (input[index + 1] === '"') {
        value += '"';
        index += 1;
      } else {
        quoted = false;
        closed = true;
      }
    } else if (character === ",") {
      endCell();
    } else if (character === "\n" || character === "\r") {
      if (character === "\r" && input[index + 1] === "\n") index += 1;
      endRow();
    } else if (character === '"' && !value.trim() && !closed) {
      value = "";
      quoted = true;
    } else if (character === '"' || (closed && character.trim())) {
      throw new Error("A CSV field has invalid quotation marks.");
    } else {
      value += character;
    }
  }
  if (quoted) throw new Error("A quoted CSV field is incomplete.");
  endRow();
  return rows;
}

export const CSV_COLUMNS = [
  "stock_id", "make", "model", "year", "price", "mileage", "condition",
  "fuel", "transmission", "description", "features", "photo_urls",
] as const;
