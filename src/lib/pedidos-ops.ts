// Operações de juntar/separar pedidos (contrato time-pedidos-estruturados). Só no workgroup informado.
import { collection, doc, serverTimestamp, writeBatch, type Firestore } from "firebase/firestore";
import type { ServiceTask, Status } from "@/lib/types";
import { ensureDate } from "@/lib/utils";
import { camposDerivados, chaveTitulo, pedidosDaTask } from "@/lib/pedidos";

const tempo = (v: any) => (v ? ensureDate(v).getTime() : Infinity);

/** Outra task do mesmo título (normalizado) na coluna indicada; a mais recente. */
export function acharMesmoTitulo(tasks: ServiceTask[], titulo: string, status: Status, ignorarId?: string): ServiceTask | undefined {
  const k = chaveTitulo(titulo);
  return tasks
    .filter((t) => t.id !== ignorarId && t.status === status && chaveTitulo(t.title) === k)
    .sort((a, b) => ensureDate(b.createdAt).getTime() - ensureDate(a.createdAt).getTime())[0];
}

/** Campos de destino ao juntar: pedidos concatenados, prazo mais cedo, prioridade de qualquer uma. */
function camposJuncao(destino: ServiceTask, novosPedidos: ReturnType<typeof pedidosDaTask>, outra: Partial<ServiceTask>, permitePrioridade: boolean) {
  const campos: Record<string, any> = camposDerivados([...pedidosDaTask(destino), ...novosPedidos]);
  const prazos = [destino.deadlineAt, outra.deadlineAt].filter(Boolean);
  if (prazos.length) campos.deadlineAt = prazos.reduce((a, b) => (tempo(a) <= tempo(b) ? a : b));
  if (permitePrioridade && (destino.isPriority || outra.isPriority)) {
    campos.isPriority = true;
    const ps = [destino.isPriority ? destino.priorityAt || destino.createdAt : null, outra.isPriority ? outra.priorityAt || outra.createdAt : null].filter(Boolean);
    campos.priorityAt = ps.reduce((a, b) => (tempo(a) <= tempo(b) ? a : b));
  }
  return campos;
}

function arquivarETirar(firestore: Firestore, batch: ReturnType<typeof writeBatch>, t: ServiceTask) {
  const archiveId = `${t.workGroupId}_${t.id}`;
  const payload: Record<string, any> = { ...t, id: archiveId, archivedAt: serverTimestamp(), isPriority: false };
  Object.keys(payload).forEach((k) => payload[k] === undefined && delete payload[k]);
  batch.set(doc(firestore, "archived_tasks", archiveId), payload);
  batch.delete(doc(firestore, `workgroups/${t.workGroupId}/tasks`, t.id));
}

/** Junta `origem` em `destino` (mesmo workgroup). Origem é arquivada. */
export async function juntarTasks(firestore: Firestore, origem: ServiceTask, destino: ServiceTask) {
  const batch = writeBatch(firestore);
  const permitePrioridade = destino.status !== "Finalizado";
  batch.update(
    doc(firestore, `workgroups/${destino.workGroupId}/tasks`, destino.id),
    camposJuncao(destino, pedidosDaTask(origem), origem, permitePrioridade)
  );
  arquivarETirar(firestore, batch, origem);
  await batch.commit();
}

/**
 * Separa um pedido de `task` para a coluna `status`. Se já houver task de mesmo título nessa coluna,
 * o pedido entra nela; senão cria task nova. Task que fica sem pedidos é arquivada.
 * Devolve "junto" ou "nova".
 */
export async function separarPedido(
  firestore: Firestore,
  tasks: ServiceTask[],
  task: ServiceTask,
  pedidoId: string,
  status: Status,
  userId: string
): Promise<"junto" | "nova"> {
  const todos = pedidosDaTask(task);
  const pedido = todos.find((p) => p.id === pedidoId);
  if (!pedido) throw new Error("Pedido não encontrado");
  const restantes = todos.filter((p) => p.id !== pedidoId);
  const batch = writeBatch(firestore);
  const tasksRef = collection(firestore, `workgroups/${task.workGroupId}/tasks`);

  if (restantes.length === 0) {
    // só havia esse pedido: é só mudar de coluna (quem chama normalmente já trata); aqui arquiva a origem.
    arquivarETirar(firestore, batch, task);
  } else {
    batch.update(doc(tasksRef, task.id), camposDerivados(restantes));
  }

  const agora = new Date();
  const existente = acharMesmoTitulo(tasks, task.title, status, task.id);
  let resultado: "junto" | "nova";
  if (existente) {
    batch.update(doc(tasksRef, existente.id), camposJuncao(existente, [pedido], task, status !== "Finalizado"));
    resultado = "junto";
  } else {
    const ref = doc(tasksRef);
    const novo: Record<string, any> = {
      id: ref.id,
      workGroupId: task.workGroupId,
      title: task.title,
      assignedUserId: task.assignedUserId,
      status,
      createdAt: task.createdAt,
      position: agora,
      deadlineAt: task.deadlineAt,
      correlationId: task.correlationId || task.id,
      isPriority: status === "Finalizado" ? false : !!task.isPriority,
      priorityAt: task.isPriority && status !== "Finalizado" ? task.priorityAt || task.createdAt : undefined,
      deadlineNotificationSent: task.deadlineNotificationSent ?? false,
      statusHistory: [{ status, timestamp: agora, userId }],
      ...camposDerivados([pedido]),
    };
    Object.keys(novo).forEach((k) => novo[k] === undefined && delete novo[k]);
    batch.set(ref, novo);
    resultado = "nova";
  }
  await batch.commit();
  return resultado;
}
