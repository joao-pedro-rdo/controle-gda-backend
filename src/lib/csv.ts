// Escrita de CSV para o Excel em pt-BR: separador ";", BOM e CRLF.

const MONTHS = "jan|fev|feb|mar|abr|apr|mai|may|jun|jul|ago|aug|set|sep|out|oct|nov|dez|dec";

// Textos que o Excel executaria como fórmula ou trocaria por data ou número ao
// abrir a planilha (ex.: "=SOMA", "1/2", "MAR2024" como placa).
const RISKY = new RegExp(`^([=+\\-@\\t\\r].*|\\d{1,2}[/-]\\d.*|0\\d+|\\d+e\\d+|(${MONTHS})-?\\d{4})$`, "is");

// O apóstrofo mantém o valor como texto; `unguard` tira na importação.
export function guard(value: string): string {
  return RISKY.test(value) ? `'${value}` : value;
}

export function unguard(value: string): string {
  return value.startsWith("'") && RISKY.test(value.slice(1)) ? value.slice(1) : value;
}

function cell(value: string): string {
  const safe = guard(value);
  return /[";\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function csvText(rows: string[][]): string {
  return `\uFEFF${rows.map((row) => row.map(cell).join(";")).join("\r\n")}\r\n`;
}
