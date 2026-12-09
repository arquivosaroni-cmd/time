// Ordem de exibição das tasks numa coluna.
// Automática: chave verde ligada primeiro, depois prazo (deadlineAt) mais cedo (sem prazo no fim),
// empate = createdAt mais antigo. Exceção: task com `ordemManual` (índice gravado ao arrastar
// dentro da mesma coluna) fica nesse índice do seu bloco até mudar de status.
// Prioritárias e não prioritárias são blocos separados; o índice manual vale dentro do bloco.
import type { ServiceTask } from "@/lib/types";
import { ensureDate } from "@/lib/utils";
import { gravacaoDoCard } from "@/lib/pedidos";

const tempo = (t: any): number | null => {
  if (!t) return null;
  const ms = ensureDate(t).getTime();
  return Number.isNaN(ms) ? null : ms;
};

function compararAuto(a: ServiceTask, b: ServiceTask): number {
  const verdeA = gravacaoDoCard(a);
  const verdeB = gravacaoDoCard(b);
  if (verdeA !== verdeB) return verdeA ? -1 : 1;

  const prazoA = tempo(a.deadlineAt);
  const prazoB = tempo(b.deadlineAt);
  if (prazoA !== prazoB) {
    if (prazoA === null) return 1;
    if (prazoB === null) return -1;
    return prazoA - prazoB;
  }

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

/** Ordem completa da coluna: bloco prioritário primeiro, depois o resto. */
export function ordenarColuna(tasks: ServiceTask[]): ServiceTask[] {
  return [
    ...ordenarBloco(tasks.filter((t) => t.isPriority)),
    ...ordenarBloco(tasks.filter((t) => !t.isPriority)),
  ];
}
