// Postos e graduações (PG) aceitos no cadastro de Militar. Servidor civil não
// entra: no domínio ele é Permissionário.

export const PG_LIST = [
  "Sd EV",
  "Sd EP",
  "Sd",
  "Cb",
  "3º Sgt",
  "2º Sgt",
  "1º Sgt",
  "S Ten",
  "Asp",
  "2º Ten",
  "1º Ten",
  "Cap",
  "Maj",
  "TC",
  "Cel",
  "Gen Bda",
  "Gen Div",
  "Gen Ex",
] as const;

export type Pg = (typeof PG_LIST)[number];

function key(value: string): string {
  return (
    value
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toUpperCase()
      // "3º", "3ª" e "3°" viram "3"; "3o" e "3a" são tratados abaixo.
      .replace(/[^A-Z0-9]/g, "")
      .replace(/^([123])[OA](?=SGT|SARGENTO|TEN)/, "$1")
  );
}

const ALIASES: Record<string, Pg> = {
  SOLDADO: "Sd",
  CABO: "Cb",
  "3SARGENTO": "3º Sgt",
  "2SARGENTO": "2º Sgt",
  "1SARGENTO": "1º Sgt",
  ST: "S Ten",
  SUBTEN: "S Ten",
  SUBTENENTE: "S Ten",
  ASPOF: "Asp",
  ASPIRANTE: "Asp",
  ASPIRANTEAOFICIAL: "Asp",
  "2TENENTE": "2º Ten",
  "1TENENTE": "1º Ten",
  CAPITAO: "Cap",
  MAJOR: "Maj",
  TENCEL: "TC",
  TENENTECORONEL: "TC",
  CORONEL: "Cel",
};

const LOOKUP = new Map<string, Pg>([
  ...PG_LIST.map((pg) => [key(pg), pg] as [string, Pg]),
  ...(Object.entries(ALIASES) as [string, Pg][]),
]);

export function parsePg(value: string): Pg | null {
  return LOOKUP.get(key(value)) ?? null;
}

// Separa "3º Sgt Silva" em PG e nome de guerra. Sem PG reconhecido, devolve o
// texto inteiro como nome de guerra.
export function splitTagName(tagName: string): { pg: Pg | null; warName: string } {
  const words = tagName.trim().split(/\s+/).filter(Boolean);
  // Prefixo mais longo primeiro ("Sd EV Silva" antes de "Sd ...").
  for (let size = Math.min(3, words.length - 1); size >= 1; size--) {
    const pg = parsePg(words.slice(0, size).join(" "));
    const warName = words.slice(size).join(" ").replace(/^[-–]\s*/, "");
    if (pg && warName) return { pg, warName };
  }
  return { pg: null, warName: words.join(" ") };
}
