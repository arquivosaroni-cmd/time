// Ordem de exibição das tasks numa coluna.
// Automática: dia do prazo (deadlineAt, fuso America/Sao_Paulo) mais cedo primeiro (sem prazo no fim);
// no mesmo dia, chave verde ligada primeiro; depois horário do prazo; empate = createdAt mais antigo. Exceção: task com `ordemManual` (índice gravado ao arrastar
// dentro da mesma coluna, ou ao soltar sobre um card de outra coluna) fica nesse índice do seu bloco até mudar de status.
// Prioritárias e não prioritárias são blocos separados; o índice manual vale dentro do bloco.
import type { ServiceTask } from "@/lib/types";
import { ensureDate } from "@/lib/utils";
import { gravacaoDoCard } from "@/lib/pedidos";

const tempo = (t: any): number | null => {
  if (!t) return null;
  const ms = ensureDate(t).getTime();
  return Number.isNaN(ms) ? null : ms;
};

// Dia (AAAA-MM-DD) no fuso de São Paulo; en-CA formata como AAAA-MM-DD, comparável como texto.
const formatoDia = new Intl.DateTimeFormat("en-CA", {
  timeZone: "America/Sao_Paulo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const diaSP = (ms: number | null): string | null =>
  ms === null ? null : formatoDia.format(new Date(ms));

function compararAuto(a: ServiceTask, b: ServiceTask): number {
  const prazoA = tempo(a.deadlineAt);
  const prazoB = tempo(b.deadlineAt);

  // 1) Dia do prazo (sem prazo no fim).
  const diaA = diaSP(prazoA);
  const diaB = diaSP(prazoB);
  if (diaA !== diaB) {
    if (diaA === null) return 1;
    if (diaB === null) return -1;
    return diaA < diaB ? -1 : 1;
  }

  // 2) No mesmo dia (ou ambas sem prazo): chave verde primeiro.
  const verdeA = gravacaoDoCard(a);
  const verdeB = gravacaoDoCard(b);
  if (verdeA !== verdeB) return verdeA ? -1 : 1;

  // 3) Horário do prazo.
  if (prazoA !== null && prazoB !== null && prazoA !== prazoB) return prazoA - prazoB;

  // 4) createdAt mais antigo.
  return (tempo(a.createdAt) ?? 0) - (tempo(b.createdAt) ?? 0);
}

const temManual = (t: ServiceTask) =>
  typeof t.ordemManual === "number" && Number.isFinite(t.ordemManual);

/** Ordena um bloco (mesma coluna, mesma prioridade): automáticas + manuais nos seus índices. */
export function ordenarBloco(tasks: ServiceTask[]): ServiceTask[] {
  const autos = tasks.filter((t) => !temManual(t)).sort(compararAuto);
  const manuais = tasks
    .filter(temManual)
    .sort((a, b) => (a.ordemManual as number) - (b.ordemManual as number) || compararAuto(a, b));
  const resultado = [...autos];
  for (const m of manuais) {
    const idx = Math.max(0, Math.min(Math.floor(m.ordemManual as number), resultado.length));
    resultado.splice(idx, 0, m);
  }
  return resultado;
}

/**
 * `ordemManual` é um índice ABSOLUTO no bloco. Quando um card entra ou sai do bloco, os índices
 * gravados dos outros cards manuais deixam de apontar para o mesmo lugar (eles "pulam" de vizinho).
 * Estas funções devolvem os `ordemManual` que fazem `ordenarBloco` reproduzir exatamente `lista`
 * (as automáticas de `lista` precisam estar na ordem automática entre si, o que vale para listas
 * vindas de `ordenarBloco` com cards tirados ou inseridos por `inserirAuto`/posição de soltura).
 */
export function indicesManuais(
  lista: ServiceTask[],
  fixar?: string
): Array<{ id: string; ordemManual: number }> {
  const mudancas: Array<{ id: string; ordemManual: number }> = [];
  lista.forEach((t, idx) => {
    if ((t.id === fixar || temManual(t)) && t.ordemManual !== idx) {
      mudancas.push({ id: t.id, ordemManual: idx });
    }
  });
  return mudancas;
}

/** Insere `task` (sem ordem manual) na lista visível do bloco: logo antes da primeira automática que vem depois dela. */
export function inserirAuto(lista: ServiceTask[], task: ServiceTask): ServiceTask[] {
  const idx = lista.findIndex((t) => !temManual(t) && compararAuto(task, t) < 0);
  const resultado = [...lista];
  resultado.splice(idx < 0 ? resultado.length : idx, 0, task);
  return resultado;
}

/** Ordem completa da coluna: bloco prioritário primeiro, depois o resto. */
export function ordenarColuna(tasks: ServiceTask[]): ServiceTask[] {
  return [
    ...ordenarBloco(tasks.filter((t) => t.isPriority)),
    ...ordenarBloco(tasks.filter((t) => !t.isPriority)),
  ];
}
