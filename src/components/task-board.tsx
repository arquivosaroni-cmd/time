"use client";

import { useMemo, useState, useEffect, useRef } from "react";
import TaskColumn from "./task-column";
import { statuses } from "@/lib/data";
import type { ServiceTask, Status, WorkGroup, WorkGroupMembership } from "@/lib/types";
import TaskEditDialog from "./task-edit-dialog";
import { useFirestore, useCollection, useMemoFirebase, useUser, useDoc } from "@/firebase";
import { collection, query, doc, arrayUnion, where, deleteField, writeBatch } from "firebase/firestore";
import { Skeleton } from "./ui/skeleton";
import { cn, ensureDate } from "@/lib/utils";
import TaskCreateDialog from "./task-create-dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";
import { Input } from "./ui/input";
import { Button } from "./ui/button";
import {
  DndContext,
  closestCenter,
  pointerWithin,
  KeyboardSensor,
  PointerSensor,
  TouchSensor,
  useSensor,
  useSensors,
  DragEndEvent,
  DragOverlay,
  defaultDropAnimationSideEffects,
  MeasuringStrategy,
  type Active,
  type Over,
  type Collision,
  type CollisionDetection,
  type DragMoveEvent,
} from '@dnd-kit/core';
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { AlvoArrastoContext, type AlvoArrasto } from "./arrasto-alvo";
import { indicesManuais, inserirAuto, ordenarBloco, ordenarColuna } from "@/lib/ordem";
import TaskCard from "./task-card";
import { Loader2, Search, X } from "lucide-react";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";
import { useToast } from "@/hooks/use-toast";
import { chaveTitulo, contarPedidos } from "@/lib/pedidos";
import { acharMesmoTitulo, juntarTasks, separarPedido } from "@/lib/pedidos-ops";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "./ui/alert-dialog";

type TaskBoardProps = {
  workGroupId: string;
};

const tabTriggerColors: Record<Status, string> = {
  Pendente: "data-[state=active]:bg-orange-500 data-[state=active]:text-white",
  'Em Produção': "data-[state=active]:bg-yellow-500 data-[state=active]:text-white",
  Finalizado: "data-[state=active]:bg-green-500 data-[state=active]:text-white",
};

const statusDisplayNames: Record<Status, string> = {
  Pendente: "Pendente",
  "Em Produção": "Produção",
  Finalizado: "Finalizado",
};

export default function TaskBoard({ workGroupId }: TaskBoardProps) {
  const firestore = useFirestore();
  const { user } = useUser();
  const [taskToEdit, setTaskToEdit] = useState<ServiceTask | null>(null);
  const [activeTab, setActiveTab] = useState<Status>(statuses[0]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isMounted, setIsMounted] = useState(false);
  const [refreshKey, setRefreshKey] = useState(0);
  const [isLargeScreen, setIsLargeScreen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [joinPending, setJoinPending] = useState<{ origem: ServiceTask; destino: ServiceTask } | null>(null);
  const [alvoArrasto, setAlvoArrasto] = useState<AlvoArrasto>(null);
  // Último ponteiro visto pela detecção de colisão (null no arrasto por teclado).
  const ponteiroRef = useRef<{ x: number; y: number } | null>(null);
  const { toast } = useToast();

  useEffect(() => {
    setIsMounted(true);
    const mql = window.matchMedia("(min-width: 1024px)");
    setIsLargeScreen(mql.matches);
    const onChange = (e: MediaQueryListEvent) => setIsLargeScreen(e.matches);
    mql.addEventListener("change", onChange);

    const timer = setTimeout(() => setRefreshKey(prev => prev + 1), 200);
    return () => {
      mql.removeEventListener("change", onChange);
      clearTimeout(timer);
    };
  }, []);

  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: { distance: 8 },
    }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 250, tolerance: 5 },
    }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    })
  );

  const tasksQuery = useMemoFirebase(() => {
    if (!workGroupId || !firestore) return null;
    return query(collection(firestore, `workgroups/${workGroupId}/tasks`));
  }, [firestore, workGroupId]);

  const { data: tasks, isLoading, error } = useCollection<ServiceTask>(tasksQuery);
  
  const filteredTasks = useMemo(() => {
    if (!tasks) return [];
    if (!searchQuery.trim()) return tasks;
    const q = searchQuery.toLowerCase();
    return tasks.filter(task => {
      const matchTitle = task.title.toLowerCase().includes(q);
      const matchDesc = task.description?.toLowerCase().includes(q);
      
      // Busca por data do prazo (deadlineAt)
      let matchDate = false;
      if (task.deadlineAt) {
        const deadline = ensureDate(task.deadlineAt);
        const formattedDate = format(deadline, "dd/MM/yyyy", { locale: ptBR });
        matchDate = formattedDate.includes(q);
      }

      return matchTitle || matchDesc || matchDate;
    });
  }, [tasks, searchQuery]);

  const userMembershipsQuery = useMemoFirebase(() => {
    if (!user || !firestore) return null;
    const membershipsCollection = collection(firestore, 'workgroup_memberships');
    return query(membershipsCollection, where('userId', '==', user.uid));
  }, [firestore, user]);

  const { data: memberships } = useCollection<WorkGroupMembership>(userMembershipsQuery);

  const workgroupIDs = useMemo(() => {
    return memberships?.map(m => m.workGroupId) || [];
  }, [memberships]);
  
  const userWorkgroupsQuery = useMemoFirebase(() => {
    if (!firestore || !user || workgroupIDs.length === 0) return null;
    return query(collection(firestore, 'workgroups'), where('id', 'in', workgroupIDs));
  }, [firestore, user, workgroupIDs]);

  const { data: userWorkgroups } = useCollection<WorkGroup>(userWorkgroupsQuery);
  
  const selectedWorkgroupRef = useMemoFirebase(() => {
    if (!firestore || !workGroupId) return null;
    return doc(firestore, 'workgroups', workGroupId);
  }, [firestore, workGroupId]);

  const { data: selectedWorkgroup } = useDoc<WorkGroup>(selectedWorkgroupRef);
  const isOwner = selectedWorkgroup?.ownerId === user?.uid;

  // Ordem visível de um bloco (coluna + prioridade), calculada com TODAS as tasks (sem o filtro de pesquisa).
  const blocoVisivel = (status: Status, prioridade: boolean) =>
    ordenarBloco((tasks || []).filter(t => t.status === status && !!t.isPriority === prioridade));

  // `soltoEm`: card de outra coluna sobre o qual a task foi solta (e se ficou abaixo dele).
  const handleStatusChange = async (taskId: string, newStatus: Status, soltoEm?: { overId: string; depois: boolean }) => {
    if (!workGroupId || !firestore || !user) return;

    const currentTask = tasks?.find(t => t.id === taskId);
    if (!currentTask) return;

    const tasksPath = `workgroups/${workGroupId}/tasks`;
    const taskRef = doc(firestore, tasksPath, taskId);
    const isPriorityUpdate = newStatus === 'Finalizado' ? false : (currentTask.isPriority ?? false);
    const mudouDeColuna = currentTask.status !== newStatus;

    // Bloco de origem sem a task: os cards manuais regravam o índice que têm na tela, senão
    // (índice absoluto) eles pulariam uma posição ao perder a task que estava acima deles.
    const reindexOrigem = mudouDeColuna
      ? indicesManuais(blocoVisivel(currentTask.status, !!currentTask.isPriority).filter(t => t.id !== taskId))
      : [];

    // Já existe task de mesmo título na coluna de destino: junta automaticamente.
    const destino = acharMesmoTitulo(tasks || [], currentTask.title, newStatus, taskId);
    if (destino && mudouDeColuna) {
      try {
        await juntarTasks(firestore, currentTask, destino);
        if (reindexOrigem.length > 0) {
          const b = writeBatch(firestore);
          reindexOrigem.forEach(m => b.update(doc(firestore, tasksPath, m.id), { ordemManual: m.ordemManual }));
          await b.commit();
        }
        toast({ title: "Pedidos juntados", description: `"${currentTask.title}" foi juntado à tarefa que já estava em ${statusDisplayNames[newStatus]}.` });
        setActiveTab(newStatus);
      } catch (error) {
        console.error("Erro ao juntar tarefas:", error);
        toast({ variant: "destructive", title: "Erro ao juntar tarefas" });
      }
      return;
    }

    // Bloco de destino com a task entrando: na posição onde foi solta (sobre um card do mesmo bloco)
    // ou na posição automática. Os manuais do destino regravam o índice para não pular de vizinho.
    let reindexDestino: Array<{ id: string; ordemManual: number }> = [];
    let ordemDaTask: number | null = null;
    if (mudouDeColuna) {
      const entrando: ServiceTask = { ...currentTask, status: newStatus, isPriority: isPriorityUpdate, ordemManual: undefined };
      const listaDestino = blocoVisivel(newStatus, isPriorityUpdate);
      const idxSolto = soltoEm ? listaDestino.findIndex(t => t.id === soltoEm.overId) : -1;
      let novaLista: ServiceTask[];
      if (soltoEm && idxSolto >= 0) {
        novaLista = [...listaDestino];
        novaLista.splice(idxSolto + (soltoEm.depois ? 1 : 0), 0, entrando);
        ordemDaTask = novaLista.indexOf(entrando);
      } else {
        novaLista = inserirAuto(listaDestino, entrando);
      }
      reindexDestino = indicesManuais(novaLista).filter(m => m.id !== taskId);
    }

    try {
      const batch = writeBatch(firestore);
      batch.update(taskRef, {
        status: newStatus,
        assignedUserId: user.uid,
        isPriority: isPriorityUpdate,
        // Mudou de status: volta à ordem automática, salvo se foi solta sobre um card da coluna nova.
        ordemManual: ordemDaTask === null ? deleteField() : ordemDaTask,
        statusHistory: arrayUnion({
          status: newStatus,
          timestamp: new Date(),
          userId: user.uid
        })
      });
      [...reindexOrigem, ...reindexDestino].forEach(m =>
        batch.update(doc(firestore, tasksPath, m.id), { ordemManual: m.ordemManual })
      );
      await batch.commit();
      setActiveTab(newStatus);
    } catch (error) {
      console.error("Erro ao atualizar status da tarefa:", error);
    }
  };

  const handleDragStart = (event: any) => {
    setActiveId(event.active.id);
    setAlvoArrasto(null);
  };

  const ehColuna = (id: unknown) => statuses.includes(id as Status);

  // Detecção pelo PONTEIRO (não pelo retângulo do card arrastado): o card sob o ponteiro, na coluna
  // sob o ponteiro. No vão entre dois cards (até 10px da borda) vale o card mais próximo; abaixo do
  // último card vale a coluna (ordem automática). Teclado (sem ponteiro): closestCenter.
  const deteccaoPeloPonteiro: CollisionDetection = (args) => {
    const p = args.pointerCoordinates;
    ponteiroRef.current = p ? { x: p.x, y: p.y } : null;
    if (!p) return closestCenter(args);
    const dentro = pointerWithin(args);
    const coluna = dentro.find(c => ehColuna(c.id));
    if (!coluna) return [];
    const statusDe = (c: Collision) => c.data?.droppableContainer?.data?.current?.status;
    const card = dentro.find(c => !ehColuna(c.id) && statusDe(c) === coluna.id);
    if (card) return [card];
    let melhor: Collision | null = null;
    let menor = Infinity;
    for (const d of args.droppableContainers) {
      if (ehColuna(d.id) || d.data.current?.status !== coluna.id) continue;
      const r = args.droppableRects.get(d.id);
      if (!r || r.height === 0 || p.y < r.top - 10 || p.y > r.bottom + 10) continue;
      const dist = p.y < r.top ? r.top - p.y : p.y > r.bottom ? p.y - r.bottom : 0;
      if (dist < menor) {
        menor = dist;
        melhor = { id: d.id, data: { droppableContainer: d, value: dist } };
      }
    }
    return melhor ? [melhor] : [coluna];
  };

  // Onde o card entra ao soltar (linha azul). Usado no movimento (linha) e no drop (gravação),
  // com as mesmas regras do handleDragEnd/handleStatusChange; null = sem posição escolhida.
  const calcularAlvo = (active: Active, over: Over | null): AlvoArrasto => {
    if (!over || !tasks) return null;
    if ((active.data.current as any)?.tipo === "pedido") return null;
    const a = tasks.find(t => t.id === active.id);
    const o = tasks.find(t => t.id === over.id);
    if (!a || !o || a.id === o.id) return null;
    if (a.status === o.status) {
      if (chaveTitulo(a.title) === chaveTitulo(o.title)) return null; // juntar (pede confirmação)
      if (!!a.isPriority !== !!o.isPriority) return null; // outro bloco: não move
    } else {
      if (!isLargeScreen) return null;
      if (acharMesmoTitulo(tasks, a.title, o.status, a.id)) return null; // junta automaticamente
      const prioridadeDestino = o.status === 'Finalizado' ? false : !!a.isPriority;
      if (!!o.isPriority !== prioridadeDestino) return null; // outro bloco: ordem automática
    }
    const p = ponteiroRef.current;
    const r = active.rect.current.translated;
    const y = p ? p.y : r ? r.top + r.height / 2 : null;
    const depois = y !== null && y > over.rect.top + over.rect.height / 2;
    return { overId: o.id, depois };
  };

  const handleDragMove = (event: DragMoveEvent) => {
    const novo = calcularAlvo(event.active, event.over);
    setAlvoArrasto(prev => (prev?.overId === novo?.overId && prev?.depois === novo?.depois ? prev : novo));
  };

  const handleSepararPedido = async (task: ServiceTask, pedidoId: string, status: Status) => {
    if (!firestore || !user || !tasks) return;
    if (task.status === status) return;
    try {
      const r = await separarPedido(firestore, tasks, task, pedidoId, status, user.uid);
      toast({
        title: r === "junto" ? "Pedido separado e juntado" : "Pedido separado",
        description: r === "junto" ? `Entrou na tarefa de mesmo título em ${statusDisplayNames[status]}.` : `Nova tarefa em ${statusDisplayNames[status]}.`,
      });
      setActiveTab(status);
    } catch (error) {
      console.error("Erro ao separar pedido:", error);
      toast({ variant: "destructive", title: "Erro ao separar pedido" });
    }
  };

  const confirmarJuncao = async () => {
    if (!joinPending || !firestore) return;
    const { origem, destino } = joinPending;
    setJoinPending(null);
    try {
      await juntarTasks(firestore, origem, destino);
      toast({ title: "Pedidos juntados" });
    } catch (error) {
      console.error("Erro ao juntar tarefas:", error);
      toast({ variant: "destructive", title: "Erro ao juntar tarefas" });
    }
  };

  const handleDragEnd = async (event: DragEndEvent) => {
    setActiveId(null);
    setAlvoArrasto(null);
    const { active, over } = event;
    if (!over || !firestore || !user || !workGroupId || !tasks) return;
    // Mesmo cálculo da linha azul: a posição gravada é a que a linha mostrou.
    const alvo = calcularAlvo(active, over);

    const activeIdVal = active.id as string;
    const overIdVal = over.id as string;

    // Pedido (sub-card) arrastado para fora do card: separa com o status da coluna onde soltou.
    const dadosAtivo = active.data.current as any;
    if (dadosAtivo?.tipo === "pedido") {
      const origem = tasks.find(t => t.id === dadosAtivo.taskId);
      if (!origem) return;
      const statusAlvo = statuses.includes(overIdVal as Status)
        ? (overIdVal as Status)
        : tasks.find(t => t.id === overIdVal)?.status;
      if (statusAlvo) handleSepararPedido(origem, dadosAtivo.pedidoId, statusAlvo);
      return;
    }

    const activeTask = tasks.find(t => t.id === activeIdVal);
    if (!activeTask) return;

    const isTargetingDifferentColumn = statuses.includes(overIdVal as Status) && activeTask.status !== overIdVal;
    const overTask = tasks.find(t => t.id === overIdVal);
    const isDroppingOverDifferentColumnTask = overTask && activeTask.status !== overTask.status;

    if (!isLargeScreen && (isTargetingDifferentColumn || isDroppingOverDifferentColumnTask)) {
      return;
    }

    if (isTargetingDifferentColumn) {
      handleStatusChange(activeIdVal, overIdVal as Status);
      return;
    }

    if (overTask && activeTask.id !== overTask.id) {
       // Mesmo título e mesma coluna: pede confirmação para juntar. Títulos diferentes não juntam.
       if (activeTask.status === overTask.status && chaveTitulo(activeTask.title) === chaveTitulo(overTask.title)) {
         setJoinPending({ origem: activeTask, destino: overTask });
         return;
       }
       // Solta sobre um card de outra coluna: entra acima ou abaixo dele, conforme a linha azul
       // (ponteiro). Sem linha (outro bloco de prioridade), ordem automática.
       if (activeTask.status !== overTask.status) {
         handleStatusChange(activeIdVal, overTask.status, alvo ?? undefined);
         return;
       }

       // Sem linha = outro bloco de prioridade: não move.
       if (!alvo) return;

       // Reordenação manual dentro da coluna (mesmo bloco de prioridade): a task arrastada
       // ganha `ordemManual` = índice onde foi solta (acima/abaixo do card, como a linha azul
       // mostrou); as outras manuais do bloco regravam o índice atual, para a exibição
       // (src/lib/ordem.ts) reproduzir exatamente esta ordem. `position`/`priorityAt` não mudam.
       const bloco = ordenarBloco(
         tasks.filter(t => t.status === activeTask.status && !!t.isPriority === !!activeTask.isPriority)
       );
       const ativa = bloco.find(t => t.id === activeIdVal);
       const semAtiva = bloco.filter(t => t.id !== activeIdVal);
       const idxAlvo = semAtiva.findIndex(t => t.id === alvo.overId);
       if (!ativa || idxAlvo < 0) return;

       const novaOrdem = [...semAtiva];
       novaOrdem.splice(idxAlvo + (alvo.depois ? 1 : 0), 0, ativa);
       if (novaOrdem.every((t, i) => t.id === bloco[i].id)) return; // soltou no mesmo lugar
       const batch = writeBatch(firestore);
       let mudou = false;
       novaOrdem.forEach((t, idx) => {
         const manual = t.id === activeIdVal || typeof t.ordemManual === "number";
         if (manual && t.ordemManual !== idx) {
           batch.update(doc(firestore, `workgroups/${workGroupId}/tasks`, t.id), { ordemManual: idx });
           mudou = true;
         }
       });
       if (!mudou) return;
       try {
         await batch.commit();
       } catch (error) {
         console.error("Erro ao reordenar tarefa:", error);
       }
    }
  };

  const handleStartEdit = (task: ServiceTask) => {
    setTaskToEdit(task);
  }
  
  const handleEditDone = () => {
    setTaskToEdit(null);
  };

  // Ordena a coluna com TODAS as tasks e só depois aplica a pesquisa: `ordemManual` é um índice
  // no bloco completo; ordenar a lista já filtrada punha os cards manuais em outro lugar.
  const filterTasksByStatus = (status: Status) => {
    const visiveis = new Set(filteredTasks.map((t) => t.id));
    return ordenarColuna((tasks || []).filter((task) => task.status === status)).filter((t) => visiveis.has(t.id));
  };

  const activeTaskSnapshot = useMemo(() => filteredTasks.find(t => t.id === activeId), [activeId, filteredTasks]);

  if (!isMounted) return null;

  return (
    <div className="flex flex-col h-full overflow-hidden relative">
      <div className="p-4 sm:p-6 lg:p-8 flex flex-row justify-between items-center gap-2 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2 sm:gap-4 flex-1">
          <div className="relative w-full max-w-lg">
            <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Pesquisar"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="pl-11 pr-11 bg-muted/10 border-white/30 rounded-full h-11 focus-visible:ring-1 focus-visible:ring-primary/50"
            />
            {searchQuery && (
              <Button
                variant="ghost"
                size="icon"
                className="absolute right-2 top-1/2 -translate-y-1/2 h-8 w-8 hover:bg-transparent rounded-full"
                onClick={() => setSearchQuery("")}
              >
                <X className="h-4 w-4 text-muted-foreground" />
                <span className="sr-only">Limpar pesquisa</span>
              </Button>
            )}
          </div>
        </div>
        {user && userWorkgroups && (
          <TaskCreateDialog
            workgroups={userWorkgroups}
            initialWorkGroupId={workGroupId}
            user={user}
          />
        )}
      </div>

      <div className="flex-1 min-h-0 px-4 sm:px-6 lg:px-8 pb-4 overflow-y-auto lg:overflow-hidden overflow-x-hidden">
        {isLoading ? (
          <div className="flex flex-col gap-4">
            <Skeleton className="h-24 w-full"/>
            <Skeleton className="h-24 w-full"/>
          </div>
        ) : error ? (
          <div className="text-destructive p-4 border rounded-md">Erro ao carregar tarefas.</div>
        ) : (
          <DndContext
            key={`dnd-context-${refreshKey}`}
            sensors={sensors}
            collisionDetection={deteccaoPeloPonteiro}
            measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
            onDragStart={handleDragStart}
            onDragMove={handleDragMove}
            onDragOver={handleDragMove}
            onDragEnd={handleDragEnd}
            onDragCancel={() => { setActiveId(null); setAlvoArrasto(null); }}
          >
            <AlvoArrastoContext.Provider value={alvoArrasto}>
            {/* Só um dos layouts é montado: os dois juntos registravam os mesmos ids de card/coluna
                no dnd-kit (o escondido, com retângulo zero, podia ganhar e desviar a detecção). */}
            {!isLargeScreen ? (
            <div className="lg:hidden h-full flex flex-col">
              <Tabs value={activeTab} onValueChange={(v) => setActiveTab(v as Status)} className="w-full h-full flex flex-col">
                <TabsList className="grid w-full grid-cols-3 mb-4 sticky top-0 bg-background z-10 p-1 rounded-full">
                  {statuses.map((s) => {
                    const count = contarPedidos(filterTasksByStatus(s));
                    return (
                      <TabsTrigger 
                        key={s} 
                        value={s} 
                        className={cn("flex items-center justify-center gap-2 rounded-full transition-all", tabTriggerColors[s])}
                      >
                        <span className="text-xs font-bold">{statusDisplayNames[s]}</span>
                        <span className="flex items-center justify-center bg-black/40 text-white text-[11px] font-black w-6 h-6 rounded-full">
                          {count}
                        </span>
                      </TabsTrigger>
                    );
                  })}
                </TabsList>
                {statuses.map((s) => (
                  <TabsContent key={s} value={s} className="flex-1 overflow-y-auto -mx-4 px-4">
                    {activeTab === s && (
                      <TaskColumn
                        id={s}
                        title={s}
                        tasks={filterTasksByStatus(s)}
                        onStatusChange={handleStatusChange}
                        onStartEdit={handleStartEdit}
                        onSepararPedido={handleSepararPedido}
                        isMobile
                        userWorkgroupIDs={workgroupIDs}
                        isOwner={isOwner}
                      />
                    )}
                  </TabsContent>
                ))}
              </Tabs>
            </div>
            ) : (
            <div className="grid grid-cols-3 grid-rows-[minmax(0,1fr)] gap-3 w-full h-full min-h-0 pb-4">
              {statuses.map((s) => (
                <TaskColumn
                  key={s}
                  id={s}
                  title={s}
                  tasks={filterTasksByStatus(s)}
                  onStatusChange={handleStatusChange}
                  onStartEdit={handleStartEdit}
                  onSepararPedido={handleSepararPedido}
                  userWorkgroupIDs={workgroupIDs}
                  isOwner={isOwner}
                />
              ))}
            </div>
            )}
            </AlvoArrastoContext.Provider>

            <DragOverlay
              dropAnimation={{
                sideEffects: defaultDropAnimationSideEffects({
                  styles: { active: { opacity: '0.5' } },
                }),
              }}
            >
              {activeId && activeId.startsWith("pedido:") ? (
                <div className="rounded-md border bg-card px-3 py-2 text-xs font-bold shadow-2xl opacity-90">Separar pedido…</div>
              ) : activeId && activeTaskSnapshot ? (
                // DndContext próprio: a cópia do card no overlay usa useSortable/useDraggable com o
                // MESMO id do card original; no contexto principal ela substituía o nó ativo medido
                // pelo dnd-kit e o overlay saía deslocado do ponteiro (e a colisão junto).
                // Largura = a do card original (o DragOverlay já aplica width/height dele).
                <DndContext>
                  <div className="w-full pointer-events-none">
                    <TaskCard
                      task={activeTaskSnapshot}
                      onStatusChange={() => {}}
                      onStartEdit={() => {}}
                      userWorkgroupIDs={workgroupIDs}
                      isOwner={isOwner}
                      isDraggingOverlay
                    />
                  </div>
                </DndContext>
              ) : null}
            </DragOverlay>
          </DndContext>
        )}
      </div>
      
      <AlertDialog open={!!joinPending} onOpenChange={(o) => !o && setJoinPending(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Juntar pedidos?</AlertDialogTitle>
            <AlertDialogDescription>
              Os pedidos de &quot;{joinPending?.origem.title}&quot; serão juntados na outra tarefa de mesmo título (prazo mais cedo; urgente se qualquer uma for). A tarefa arrastada será arquivada.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
            <AlertDialogAction onClick={confirmarJuncao} className="rounded-full">Juntar</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

       {taskToEdit && userWorkgroups && (
        <TaskEditDialog
          task={taskToEdit}
          workgroups={userWorkgroups}
          onOpenChange={(open) => !open && handleEditDone()}
          onTaskUpdate={handleEditDone}
        />
      )}
    </div>
  );
}
