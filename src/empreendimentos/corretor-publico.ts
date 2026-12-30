export type CorretorPublicoRow = {
  name: string;
  codigo: string;
  email: string;
  phone: string | null;
  whatsapp: string | null;
  creci: string | null;
};

export type CorretorPublico = {
  nome: string;
  telefone: string | null;
  email: string | null;
  creci: string | null;
  slug: string;
};

export function slugifyPublicoNome(value: string, fallback: string) {
  const slug = value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
  return slug || fallback;
}

/** Nome do corretor no link, com o código para não misturar homônimos. */
export function slugifyCorretorPublico(name: string, codigo?: string | null) {
  const nome = slugifyPublicoNome(name, "corretor");
  const code = codigo?.trim() ? slugifyPublicoNome(codigo, "") : "";
  const slug = code ? `${nome}-${code}` : nome;
  return slug.slice(0, 80);
}

export function corretorPublicoSlugMatches(
  user: { name: string; codigo: string },
  slug: string,
) {
  const wanted = slug.trim().toLowerCase();
  if (!wanted) return false;
  if (slugifyCorretorPublico(user.name, user.codigo) === wanted) return true;
  return slugifyPublicoNome(user.name, "corretor") === wanted;
}

export function presentCorretorPublico(user: CorretorPublicoRow): CorretorPublico {
  const telefone = user.whatsapp?.trim() || user.phone?.trim() || null;
  return {
    nome: user.name.trim(),
    telefone,
    email: user.email.trim() || null,
    creci: user.creci?.trim() || null,
    slug: slugifyCorretorPublico(user.name, user.codigo),
  };
}

export function escolherCorretorPublico(
  users: CorretorPublicoRow[],
  slug: string,
): CorretorPublico | null {
  const wanted = slug.trim().toLowerCase();
  const exact = users.filter(
    (user) => slugifyCorretorPublico(user.name, user.codigo) === wanted,
  );
  if (exact.length === 1) return presentCorretorPublico(exact[0]!);
  if (exact.length > 1) return null;
  const byName = users.filter(
    (user) => slugifyPublicoNome(user.name, "corretor") === wanted,
  );
  if (byName.length === 1) return presentCorretorPublico(byName[0]!);
  return null;
}
