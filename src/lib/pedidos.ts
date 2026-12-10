// Leitura (só exibição) dos blocos "PEDIDO N" que o backend pedidos-trofeus grava na description.
// Mesma regra de app/blocos.py: uma linha (sem espaços nas pontas) igual a "PEDIDO <número>" abre um bloco.
// Nada aqui altera o texto salvo.

// ---- Contrato "pedidos estruturados" (/root/co/contratos/time-pedidos-estruturados.md) ----
import type { ServiceTask } from "@/lib/types";

export type Pedido = { id: string; texto: string; criadoEm: any; gravacao: boolean };

/** Mesma normalização de blocos.chave_titulo do backend (tira "[REVISAR]", acento, caixa, espaços extras). */
export function chaveTitulo(titulo: string | undefined | null): string {
  const base = (titulo || "").replace("[REVISAR]", " ").normalize("NFKD").replace(/[̀-ͯ]/g, "");
  return base.toLowerCase().split(/\s+/).filter(Boolean).join(" ");
}

export function novoIdPedido(): string {
  const u =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(16).slice(2)}`;
  return `man-${u}`;
}

/** true se a task já tem o campo `pedidos` (estruturado). */
export function temPedidos(task: Pick<ServiceTask, "pedidos">): boolean {
  return Array.isArray(task.pedidos) && task.pedidos.length > 0;
}

/** Quantidade de pedidos para os contadores: card com N itens em `pedidos` conta N; sem `pedidos` conta 1. */
export function contarPedidos(tasks: Array<Pick<ServiceTask, "pedidos">>): number {
  return tasks.reduce((soma, t) => soma + (temPedidos(t) ? (t.pedidos as unknown[]).length : 1), 0);
}

/** Pedidos da task. Sem o campo `pedidos`: blocos "PEDIDO N" da descrição, ou 1 pedido implícito (descrição inteira). */
export function pedidosDaTask(task: ServiceTask): Pedido[] {
  if (temPedidos(task)) return task.pedidos as Pedido[];
  const agr = separarPedidos(task.description);
  if (agr) {
    return agr.blocos.map((b) => ({
      id: novoIdPedido(),
      texto: b.corpo,
      criadoEm: task.createdAt,
      gravacao: !!task.showStatusColor,
    }));
  }
  return [{ id: novoIdPedido(), texto: task.description || "", criadoEm: task.createdAt, gravacao: !!task.showStatusColor }];
}

const CABECALHO_TOTAL = "Quantidade total (todos os pedidos):";
const QTD = /^Quantidade total:\s*(\d{1,6})\s*$/im;

/** Descrição derivada (igual a blocos.juntar do backend, sem linhas "antes"). */
export function descricaoDosPedidos(pedidos: Pedido[]): string {
  if (pedidos.length === 1) return pedidos[0].texto;
  const qts = pedidos.map((p) => QTD.exec(p.texto));
  const partes: string[] = [];
  if (qts.some(Boolean)) {
    const total = qts.reduce((s, m) => s + (m ? parseInt(m[1], 10) : 0), 0);
    partes.push(`${CABECALHO_TOTAL} ${total}${qts.every(Boolean) ? "" : " (há pedido sem quantidade)"}`);
  }
  pedidos.forEach((p, i) => partes.push(["PEDIDO " + (i + 1)].concat(p.texto ? [p.texto] : []).join("\n")));
  return partes.join("\n\n");
}

/** Campos derivados que acompanham qualquer escrita de `pedidos`. */
export function camposDerivados(pedidos: Pedido[]) {
  return {
    pedidos,
    pedidoIds: pedidos.map((p) => p.id),
    description: descricaoDosPedidos(pedidos),
    showStatusColor: pedidos.some((p) => p.gravacao),
  };
}

/** Chave verde do card: acesa se QUALQUER pedido tem gravação. */
export function gravacaoDoCard(task: ServiceTask): boolean {
  if (temPedidos(task)) return (task.pedidos as Pedido[]).some((p) => p.gravacao);
  return !!task.showStatusColor;
}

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
