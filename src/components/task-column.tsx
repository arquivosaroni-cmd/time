"use client";

import { useMemo, useState } from "react";
import { ScrollArea } from "@/components/ui/scroll-area";
import TaskCard from "./task-card";
import { ServiceTask, Status } from "@/lib/types";
import { cn, ensureDate } from "@/lib/utils";
import { gravacaoDoCard } from "@/lib/pedidos";
import { Archive, History, Loader2 } from "lucide-react";
import { Button } from "./ui/button";
import Link from "next/link";
import { Separator } from "./ui/separator";
import { Badge } from "./ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "./ui/alert-dialog";
import { useFirestore } from "@/firebase";
import { useToast } from "@/hooks/use-toast";
import {
  collection,
  doc,
  DocumentReference,
  getDocs,
  serverTimestamp,
  writeBatch,
} from "firebase/firestore";
import { useDroppable } from "@dnd-kit/core";
import {
  SortableContext,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable";

type TaskColumnProps = {
  id: string;
  title: Status;
  tasks: ServiceTask[];
  onStatusChange: (taskId: string, status: Status) => void;
  onStartEdit: (task: ServiceTask) => void;
  onSepararPedido?: (task: ServiceTask, pedidoId: string, status: Status) => void;
  isMobile?: boolean;
  userWorkgroupIDs: string[];
  isOwner: boolean;
};

const statusColors: Record<Status, string> = {
  Pendente: "text-orange-500",
  "Em Produção": "text-yellow-500",
  Finalizado: "text-green-500",
};

const badgeStatusColors: Record<Status, string> = {
  Pendente: "text-background border-orange-500 bg-orange-500",
  "Em Produção": "text-background border-yellow-500 bg-yellow-500",
  Finalizado: "text-background border-green-500 bg-green-500",
};

const statusDisplayNames: Record<Status, string> = {
  Pendente: "Pendente",
  "Em Produção": "Produção",
  Finalizado: "Finalizado",
};

export default function TaskColumn({ id, title, tasks, onStatusChange, onStartEdit, onSepararPedido, isMobile = false, userWorkgroupIDs, isOwner }: TaskColumnProps) {
  const { setNodeRef, isOver } = useDroppable({ id });
  const firestore = useFirestore();
  const { toast } = useToast();
  const [isArchivingAll, setIsArchivingAll] = useState(false);

  // Ordem automática (o campo `position` continua no banco, mas não é usado na exibição):
  // prioritárias em bloco separado; dentro de cada bloco, chave verde ligada primeiro,
  // depois prazo (deadlineAt) mais cedo, sem prazo no fim, empate = createdAt mais antigo.
  const sortedTasks = useMemo(() => {
    const tempo = (t: any): number | null => {
      if (!t) return null;
      const ms = ensureDate(t).getTime();
      return Number.isNaN(ms) ? null : ms;
    };
    return [...tasks].sort((a, b) => {
      if (!!a.isPriority !== !!b.isPriority) return a.isPriority ? -1 : 1;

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
    });
  }, [tasks]);

  const priorityTasks = sortedTasks.filter(t => t.isPriority);
  const regularTasks = sortedTasks.filter(t => !t.isPriority);
  const isFinalized = title === 'Finalizado';

  const handleArchiveAll = async () => {
    if (!firestore || sortedTasks.length === 0 || isArchivingAll) return;

    setIsArchivingAll(true);
    try {
      const correlationIds = new Set(
        sortedTasks.map((t) => t.correlationId || t.id)
      );
      const targetWorkgroupIds = Array.from(
        new Set(
          [...userWorkgroupIDs, ...sortedTasks.map((t) => t.workGroupId)].filter(
            Boolean
          )
        )
      );

      const refsToDelete = new Map<string, DocumentReference>();
      for (const task of sortedTasks) {
        const directRef = doc(
          firestore,
          `workgroups/${task.workGroupId}/tasks`,
          task.id
        );
        refsToDelete.set(directRef.path, directRef);
      }

      for (const wgId of targetWorkgroupIds) {
        try {
          const snap = await getDocs(
            collection(firestore, `workgroups/${wgId}/tasks`)
          );
          snap.forEach((d) => {
            const data = d.data();
            if (
              (data.correlationId && correlationIds.has(data.correlationId)) ||
              correlationIds.has(d.id)
            ) {
              refsToDelete.set(d.ref.path, d.ref);
            }
          });
        } catch (err) {
          console.error(
            `Erro ao buscar tarefas correlacionadas no grupo ${wgId}:`,
            err
          );
        }
      }

      const operations: Array<(batch: ReturnType<typeof writeBatch>) => void> =
        [];

      for (const task of sortedTasks) {
        const archiveId = `${task.workGroupId}_${task.id}`;
        const archivedTaskRef = doc(firestore, "archived_tasks", archiveId);
        const archivedPayload: Record<string, any> = {
          ...task,
          id: archiveId,
          archivedAt: serverTimestamp(),
          isPriority: false,
        };
        Object.keys(archivedPayload).forEach((key) => {
          if (archivedPayload[key] === undefined) {
            delete archivedPayload[key];
          }
        });
        operations.push((batch) => batch.set(archivedTaskRef, archivedPayload));
      }

      refsToDelete.forEach((ref) => {
        operations.push((batch) => batch.delete(ref));
      });

      const CHUNK_SIZE = 400;
      for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
        const batch = writeBatch(firestore);
        const chunk = operations.slice(i, i + CHUNK_SIZE);
        chunk.forEach((op) => op(batch));
        await batch.commit();
      }

      toast({
        title: "Tarefas arquivadas",
        description: `${sortedTasks.length} ${
          sortedTasks.length === 1
            ? "tarefa finalizada foi arquivada."
            : "tarefas finalizadas foram arquivadas."
        }`,
      });
    } catch (error) {
      console.error("Erro ao arquivar todas as tarefas:", error);
      toast({
        variant: "destructive",
        title: "Erro ao arquivar tarefas",
        description: "Não foi possível arquivar todas as tarefas finalizadas.",
      });
    } finally {
      setIsArchivingAll(false);
    }
  };

  const content = (
    <div 
      ref={setNodeRef} 
      className={cn(
        "min-h-full transition-colors duration-200",
        isOver && "bg-primary/5 rounded-lg border-2 border-dashed border-primary/20"
      )}
    >
      <div className="space-y-2 p-1">
        {sortedTasks.length > 0 ? (
          <>
            {isFinalized ? (
              <SortableContext
                items={sortedTasks.map(t => t.id)}
                strategy={verticalListSortingStrategy}
              >
                {sortedTasks.map(task => (
                  <TaskCard 
                    key={task.id} 
                    task={task} 
                    onStatusChange={onStatusChange} 
                    onStartEdit={onStartEdit}
                    onSepararPedido={onSepararPedido}
                    userWorkgroupIDs={userWorkgroupIDs}
                    isOwner={isOwner}
                  />
                ))}
              </SortableContext>
            ) : (
              <>
                <SortableContext
                  items={priorityTasks.map(t => t.id)}
                  strategy={verticalListSortingStrategy}
                >
                  <div className="space-y-2 mb-4">
                    {priorityTasks.map(task => (
                      <TaskCard 
                        key={task.id} 
                        task={task} 
                        onStatusChange={onStatusChange} 
                        onStartEdit={onStartEdit}
                        onSepararPedido={onSepararPedido}
                    userWorkgroupIDs={userWorkgroupIDs}
                        isOwner={isOwner}
                      />
                    ))}
                  </div>
                </SortableContext>

                {regularTasks.length > 0 && (
                  <div className="space-y-2">
                    {priorityTasks.length > 0 && (
                      <div className="flex items-center gap-2 px-1 py-4">
                        <Separator className="flex-1 h-[1px] bg-white/10" />
                        <span className="text-[9px] font-black uppercase tracking-tighter whitespace-nowrap text-white/40">
                          Outras Tarefas
                        </span>
                        <Separator className="flex-1 h-[1px] bg-white/10" />
                      </div>
                    )}
                    <SortableContext
                      items={regularTasks.map(t => t.id)}
                      strategy={verticalListSortingStrategy}
                    >
                      <div className="space-y-2">
                        {regularTasks.map(task => (
                          <TaskCard 
                            key={task.id} 
                            task={task} 
                            onStatusChange={onStatusChange} 
                            onStartEdit={onStartEdit}
                            onSepararPedido={onSepararPedido}
                    userWorkgroupIDs={userWorkgroupIDs}
                            isOwner={isOwner}
                          />
                        ))}
                      </div>
                    </SortableContext>
                  </div>
                )}
              </>
            )}
          </>
        ) : (
          <div className="flex items-center justify-center h-full text-xs text-muted-foreground py-10 opacity-50">
            Vazio
          </div>
        )}
      </div>
      
      {isFinalized && (
        <div className="mt-4 px-1 space-y-2">
          {isOwner && (
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={sortedTasks.length === 0 || isArchivingAll}
                  className="w-full text-[11px] h-8 border-green-500/30 text-green-400 hover:bg-green-500/10 hover:text-green-300 hover:border-green-500/50"
                >
                  {isArchivingAll ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Archive className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  Arquivar todos
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Arquivar todas as tarefas finalizadas?</AlertDialogTitle>
                  <AlertDialogDescription>
                    Isso irá arquivar {sortedTasks.length}{" "}
                    {sortedTasks.length === 1 ? "tarefa finalizada" : "tarefas finalizadas"} e removê-las de todos os grupos.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
                  <AlertDialogAction
                    onClick={handleArchiveAll}
                    className="bg-green-600 hover:bg-green-700 text-white rounded-full"
                  >
                    Confirmar
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Button variant="outline" size="sm" className="w-full text-[11px] h-8 opacity-70 hover:opacity-100" asChild>
            <Link href="/history">
              <History className="mr-1.5 h-3.5 w-3.5" />
              Histórico
            </Link>
          </Button>
        </div>
      )}
    </div>
  );

  if (isMobile) {
    return <div className="space-y-4">{content}</div>;
  }

  return (
    <div className="flex flex-col h-full min-h-0 w-full min-w-0">
      <div className="flex items-center justify-between p-3 rounded-t-lg bg-card/40 border-b shrink-0">
        <h2 className={cn("font-bold text-xs uppercase tracking-widest", statusColors[title])}>
          {statusDisplayNames[title]}
        </h2>
        <Badge variant="outline" className={cn("text-[10px] h-5 min-w-[20px] justify-center font-bold text-background", badgeStatusColors[title])}>
          {sortedTasks.length}
        </Badge>
      </div>
      <ScrollArea className="p-2 bg-card/20 rounded-b-lg flex-1 min-h-0">
        {content}
      </ScrollArea>
    </div>
  );
}
