// Leitura (só exibição) dos blocos "PEDIDO N" que o backend pedidos-trofeus grava na description.
// Mesma regra de app/blocos.py: uma linha (sem espaços nas pontas) igual a "PEDIDO <número>" abre um bloco.
// Nada aqui altera o texto salvo.

export type PedidoBloco = { titulo: string; corpo: string };
export type DescricaoAgrupada = { antes: string; blocos: PedidoBloco[] };

const MARCA = /^PEDIDO \d+$/;

/** null = descrição comum (menos de 2 blocos): exibir exatamente como antes. */
export function separarPedidos(descricao: string | undefined | null): DescricaoAgrupada | null {
  if (!descricao) return null;
  const linhas = descricao.split("\n");
  const marcas: number[] = [];
  linhas.forEach((l, i) => {
    if (MARCA.test(l.trim())) marcas.push(i);
  });
  if (marcas.length < 2) return null;
  const blocos = marcas.map((inicio, n) => ({
    titulo: linhas[inicio].trim(),
    corpo: linhas.slice(inicio + 1, marcas[n + 1] ?? linhas.length).join("\n").replace(/^\n+|\n+$/g, ""),
  }));
  return { antes: linhas.slice(0, marcas[0]).join("\n").replace(/^\n+|\n+$/g, ""), blocos };
}
