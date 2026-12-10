"use client";

import { useMemo, useEffect, useState, type ReactNode } from "react";
import {
  Card,
  CardTitle,
} from "@/components/ui/card";
import { ServiceTask, Status, UserProfile } from "@/lib/types";
import { cn, ensureDate } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Button } from "./ui/button";
import { Switch } from "@/components/ui/switch";
import { MoreHorizontal, Trash2, Edit, ArrowRight, ArrowLeft, Clock, Archive, GripVertical } from "lucide-react";
import { useFirestore, useUser, useDoc, useMemoFirebase } from "@/firebase";
import { doc, collection, query, where, getDocs, writeBatch, serverTimestamp, updateDoc } from "firebase/firestore";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from "./ui/alert-dialog";
import StatusHistory from "./status-history";
import { Avatar, AvatarFallback, AvatarImage } from "./ui/avatar";
import { Skeleton } from "./ui/skeleton";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "./ui/accordion";
import { useToast } from "@/hooks/use-toast";
import { useSortable } from "@dnd-kit/sortable";
import { useDraggable } from "@dnd-kit/core";
import { statuses } from "@/lib/data";
import { Split } from "lucide-react";
import { type Pedido, temPedidos, gravacaoDoCard } from "@/lib/pedidos";
import { CSS } from "@dnd-kit/utilities";
import { useAlvoArrasto } from "./arrasto-alvo";
import { Progress } from "@/components/ui/progress";
import { Badge } from "@/components/ui/badge";
import PedidosDescription from "./pedidos-description";
import { separarPedidos } from "@/lib/pedidos";
import { format } from "date-fns";
import { ptBR } from "date-fns/locale";

const statusBorderColors: Record<Status, string> = {
  Pendente: "border-l-4 border-l-orange-400",
  "Em Produção": "border-l-4 border-l-yellow-400",
  Finalizado: "border-l-4 border-l-green-400",
};

const priorityBorderColors: Record<Status, string> = {
  Pendente: "border-2 border-orange-400/50 border-l-orange-400",
  "Em Produção": "border-2 border-yellow-400/50 border-l-yellow-400",
  Finalizado: "border-2 border-green-400/50 border-l-green-400",
};

type TaskCardProps = {
  task: ServiceTask;
  onStatusChange: (taskId: string, newStatus: Status) => void;
  onStartEdit: (task: ServiceTask) => void;
  onSepararPedido?: (task: ServiceTask, pedidoId: string, status: Status) => void;
  userWorkgroupIDs: string[];
  isOwner: boolean;
  isDraggingOverlay?: boolean;
};

const UserDisplay = ({ userId }: { userId: string }) => {
  const firestore = useFirestore();
  const userProfileRef = useMemoFirebase(() => {
    if (!userId || !firestore) return null;
    return doc(firestore, 'users', userId);
  }, [firestore, userId]);
  
  const { data: userProfile, isLoading: userLoading } = useDoc<UserProfile>(userProfileRef);

  if (userLoading) return <Skeleton className="h-4 w-20" />;
  
  return (
    <div className="flex items-center gap-1.5">
      <Avatar className="w-4 h-4">
        <AvatarImage src={userProfile?.photoUrl} />
        <AvatarFallback className="text-[10px]">{userProfile?.name?.charAt(0)}</AvatarFallback>
      </Avatar>
      <span className="text-[11px] font-medium text-muted-foreground">
        {(userProfile?.name?.split(' ')[0] || '')}
      </span>
    </div>
  );
};

const colunasNomes: Record<Status, string> = { Pendente: "Pendente", "Em Produção": "Produção", Finalizado: "Finalizado" };

// Sinalizadores do sub-card na cor da coluna (mesmas cores das colunas/bordas dos cards).
const subCardCores: Record<Status, { borda: string; faixa: string; marcador: string }> = {
  Pendente: { borda: "border-orange-400/40 bg-orange-500/5", faixa: "border-l-orange-400", marcador: "text-orange-500" },
  "Em Produção": { borda: "border-yellow-400/40 bg-yellow-500/5", faixa: "border-l-yellow-400", marcador: "text-yellow-500" },
  Finalizado: { borda: "border-green-400/40 bg-green-500/5", faixa: "border-l-green-400", marcador: "text-green-500" },
};

function PedidoSubCard({
  task,
  pedidoId,
  gravacao,
  numero,
  onToggle,
  onSeparar,
  onMover,
  unico,
  disabled,
  children,
}: {
  task: ServiceTask;
  pedidoId: string;
  gravacao: boolean;
  numero: number;
  onToggle: (checked: boolean) => void;
  onSeparar?: (status: Status) => void;
  /** Card de um pedido só: → / ← movem o card inteiro (sem separar, sem gravar nada novo). */
  onMover?: (status: Status) => void;
  unico?: boolean;
  disabled?: boolean;
  children: ReactNode;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({
    id: `pedido:${task.id}:${pedidoId}`,
    disabled: disabled || unico,
    data: { tipo: "pedido", taskId: task.id, pedidoId },
  });
  const mover = unico ? onMover : onSeparar;
  const destinos = statuses.filter((s) => s !== task.status);
  const idx = statuses.indexOf(task.status);
  const anterior = idx > 0 ? statuses[idx - 1] : null;
  const proximo = idx >= 0 && idx < statuses.length - 1 ? statuses[idx + 1] : null;
  const cores = subCardCores[task.status] ?? subCardCores.Pendente;
  return (
    <div
      ref={setNodeRef}
      className={cn(
        "w-full mx-auto rounded-md border p-2 flex gap-2 border-l-4",
        cores.borda,
        gravacao ? cores.faixa : "border-l-muted-foreground/30",
        isDragging && "opacity-30"
      )}
    >
      {!unico && (
        <div
          {...attributes}
          {...listeners}
          className="cursor-grab active:cursor-grabbing text-muted-foreground/60 hover:text-foreground touch-none shrink-0 pt-0.5"
          style={{ touchAction: "none" }}
          aria-label="Arrastar pedido para outra coluna"
        >
          <GripVertical className="h-4 w-4" />
        </div>
      )}
      <div className="flex-1 min-w-0">
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className={cn("text-[11px] font-black uppercase tracking-wider", cores.marcador)}>PEDIDO {numero}</span>
          <div className="flex items-center gap-1">
            {mover && anterior && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Mover este pedido para ${colunasNomes[anterior]}`}
                title={`Mover este pedido para ${colunasNomes[anterior]}`}
                onClick={() => mover(anterior)}
                className="h-9 w-9 rounded-full bg-transparent border-red-500/30 text-red-400 hover:bg-red-500/10 hover:text-red-300 hover:border-red-500/50"
              >
                <ArrowLeft className="h-4 w-4" />
              </Button>
            )}
            {mover && proximo && (
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label={`Mover este pedido para ${colunasNomes[proximo]}`}
                title={`Mover este pedido para ${colunasNomes[proximo]}`}
                onClick={() => mover(proximo)}
                className="h-9 w-9 rounded-full bg-transparent border-green-500/30 text-green-400 hover:bg-green-500/10 hover:text-green-300 hover:border-green-500/50"
              >
                <ArrowRight className="h-4 w-4" />
              </Button>
            )}
            <Switch
              checked={gravacao}
              onCheckedChange={onToggle}
              className="scale-75 data-[state=checked]:bg-green-500"
            />
            {onSeparar && !unico && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" className="h-6 w-6 rounded-full">
                    <MoreHorizontal className="h-3.5 w-3.5" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  {destinos.map((s) => (
                    <DropdownMenuItem key={s} onSelect={() => onSeparar(s)}>
                      <Split className="mr-2 h-4 w-4" />
                      <span>Separar pedido → {colunasNomes[s]}</span>
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </div>
        {children}
      </div>
    </div>
  );
}

export default function TaskCard({ task, onStatusChange, onStartEdit, onSepararPedido, userWorkgroupIDs, isOwner, isDraggingOverlay }: TaskCardProps) {
  const firestore = useFirestore();
  const { toast } = useToast();
  const [now, setNow] = useState(new Date());
  
  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({
    id: task.id,
    disabled: isDraggingOverlay,
    data: {
      isPriority: task.isPriority,
      status: task.status
    }
  });

  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  const deadlineProgress = useMemo(() => {
    const start = ensureDate(task.createdAt);
    const end = ensureDate(task.deadlineAt);
    if (!start || !end) return null;

    const total = end.getTime() - start.getTime();
    const elapsed = now.getTime() - start.getTime();

    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const startOfDeadline = new Date(end.getFullYear(), end.getMonth(), end.getDate());
    const diffDays = Math.round(
      (startOfDeadline.getTime() - startOfToday.getTime()) / (1000 * 60 * 60 * 24)
    );
    const dueLabel = diffDays === 0 ? "HOJE" : diffDays === 1 ? "AMANHÃ" : null;
    
    if (total <= 0) {
      return {
        progress: 100,
        isExpired: true,
        date: end,
        dueLabel,
      };
    }

    const progressValue = Math.min(Math.max((elapsed / total) * 100, 0), 100);
    
    return {
      progress: progressValue,
      isExpired: elapsed >= total,
      date: end,
      dueLabel,
    };
  }, [task.createdAt, task.deadlineAt, now]);

  const pedidosEstruturados = temPedidos(task) ? (task.pedidos as Pedido[]) : null;
  const pedidosCount = useMemo(
    () => pedidosEstruturados?.length ?? separarPedidos(task.description)?.blocos.length ?? 0,
    [pedidosEstruturados, task.description]
  );
  const mostrarSubCards = (pedidosEstruturados?.length ?? 0) > 1;
  const gravacaoCard = gravacaoDoCard(task);

  const handleTogglePedido = async (pedidoId: string, checked: boolean) => {
    if (!firestore || !pedidosEstruturados) return;
    const novos = pedidosEstruturados.map((p) => (p.id === pedidoId ? { ...p, gravacao: checked } : p));
    try {
      await updateDoc(doc(firestore, `workgroups/${task.workGroupId}/tasks`, task.id), {
        pedidos: novos,
        showStatusColor: novos.some((p) => p.gravacao),
      });
    } catch (error) {
      console.error("Erro ao alternar gravação do pedido:", error);
      toast({ variant: "destructive", title: "Erro ao atualizar pedido" });
    }
  };

  const style = {
    transform: transform ? CSS.Translate.toString(transform) : undefined,
    transition,
    opacity: isDragging ? 0.3 : 1,
    zIndex: isDragging ? 50 : 'auto',
  };

  // Linha azul de destino: vem do task-board (calculada pelo ponteiro, a mesma usada ao soltar).
  const alvo = useAlvoArrasto();
  const linha = !isDraggingOverlay && alvo?.overId === task.id ? (alvo.depois ? "depois" : "antes") : null;

  const handleDelete = async () => {
    if (!firestore) return;
    try {
      const batch = writeBatch(firestore);
      const correlationId = task.correlationId || task.id;
      
      for (const wgId of userWorkgroupIDs) {
        const q = query(collection(firestore, `workgroups/${wgId}/tasks`), where("correlationId", "==", correlationId));
        const snap = await getDocs(q);
        snap.forEach(d => batch.delete(d.ref));
        if (!task.correlationId && wgId === task.workGroupId) {
          batch.delete(doc(firestore, `workgroups/${wgId}/tasks`, task.id));
        }
      }
      await batch.commit();
      toast({ title: "Tarefa excluída universalmente" });
    } catch (error) {
      console.error("Erro ao excluir tarefa:", error);
      toast({ variant: "destructive", title: "Erro ao excluir" });
    }
  };

  const handleArchiveTask = async () => {
    if (!firestore) return;
    try {
      const batch = writeBatch(firestore);
      const correlationId = task.correlationId || task.id;
      const archiveId = `${task.workGroupId}_${task.id}`;
      const archivedTaskRef = doc(firestore, "archived_tasks", archiveId);
      
      batch.set(archivedTaskRef, {
        ...task,
        id: archiveId,
        archivedAt: serverTimestamp(),
        isPriority: false, 
      });

      for (const wgId of userWorkgroupIDs) {
        const q = query(collection(firestore, `workgroups/${wgId}/tasks`), where("correlationId", "==", correlationId));
        const snap = await getDocs(q);
        snap.forEach(d => batch.delete(d.ref));
        if (!task.correlationId && wgId === task.workGroupId) {
          batch.delete(doc(firestore, `workgroups/${wgId}/tasks`, task.id));
        }
      }
      await batch.commit();
      toast({ title: "Tarefa arquivada universalmente" });
    } catch (error) {
      console.error("Erro ao arquivar:", error);
      toast({ variant: "destructive", title: "Erro ao arquivar" });
    }
  };

  const handleToggleStatusColor = async (checked: boolean) => {
    if (!firestore) return;
    const taskRef = doc(firestore, `workgroups/${task.workGroupId}/tasks`, task.id);
    try {
      if (temPedidos(task)) {
        // card agrupado: liga/desliga a gravação de todos os pedidos
        await updateDoc(taskRef, {
          pedidos: (task.pedidos as Pedido[]).map((p) => ({ ...p, gravacao: checked })),
          showStatusColor: checked,
        });
      } else {
        await updateDoc(taskRef, { showStatusColor: checked });
      }
    } catch (error) {
      console.error("Erro ao alternar cor de status:", error);
      toast({ variant: "destructive", title: "Erro ao atualizar tarefa" });
    }
  };

  const nextStatus = task.status === 'Pendente' ? 'Em Produção' : task.status === 'Em Produção' ? 'Finalizado' : null;
  const buttonText = task.status === 'Pendente' ? 'Iniciar' : 'Finalizar';

  const borderClass = gravacaoCard
    ? (task.isPriority ? priorityBorderColors[task.status] : statusBorderColors[task.status])
    : "border-l-4 border-l-muted-foreground/30";

  const getProgressStrokeColor = (progress: number) => {
    if (progress < 30) return "#3b82f6";
    if (progress < 60) return "#22c55e";
    return "#ef4444";
  };

  const radius = 28;
  const circumference = 2 * Math.PI * radius;
  const arcLength = (270 / 360) * circumference;
  const gapLength = circumference - arcLength;

  return (
    <div 
      ref={setNodeRef} 
      style={style} 
      className="select-none transition-all duration-200 relative"
    >
      {/* Linha no meio do vão entre cards (mb-3 + space-y-2 = 20px), sem alterar o layout:
          se a linha empurrasse o card, os retângulos mudariam no meio do arrasto. */}
      {linha && (
        <div
          className={cn(
            "absolute left-0 right-0 h-1 rounded-full bg-primary z-20 pointer-events-none",
            linha === "antes" ? "-top-3" : "bottom-0"
          )}
        />
      )}
      <Card className={cn(
          "mb-3 transition-all duration-200 flex flex-col overflow-hidden relative group select-none data-[state=open]:bg-accent/10 data-[state=open]:shadow-lg",
          borderClass,
          isDraggingOverlay && "shadow-2xl opacity-90"
      )}>
        <Accordion type="single" collapsible className="w-full">
          <AccordionItem value={task.id} className="border-b-0">
            <div className="flex items-center w-full relative">
              <div 
                {...attributes} 
                {...listeners} 
                className="cursor-grab active:cursor-grabbing w-10 py-3 flex items-center justify-center text-muted-foreground/60 hover:text-foreground transition-colors shrink-0 z-10 touch-none"
                style={{ touchAction: 'none' }}
              >
                <GripVertical className="h-4 w-4" />
              </div>
              
              <AccordionTrigger className="flex-1 py-4 px-3 hover:no-underline flex items-center justify-between text-left group w-full">
                <div className="flex flex-col gap-1.5 w-full pr-8">
                  <div className="flex items-start justify-between gap-2 w-full">
                    <CardTitle className="text-sm font-semibold leading-tight break-words">
                      {task.title}
                      {pedidosCount > 1 && (
                        <Badge variant="secondary" className="ml-2 align-middle text-[10px] px-1.5 py-0">
                          {pedidosCount} pedidos
                        </Badge>
                      )}
                    </CardTitle>
                    {deadlineProgress?.dueLabel && task.status !== 'Finalizado' && (
                      <span
                        className={cn(
                          "text-[10px] font-black uppercase tracking-wider shrink-0 leading-tight",
                          deadlineProgress.dueLabel === "HOJE"
                            ? "text-red-500"
                            : "text-amber-400"
                        )}
                      >
                        {deadlineProgress.dueLabel}
                      </span>
                    )}
                  </div>
                  {deadlineProgress && task.status !== 'Finalizado' && (
                    <div className="w-full space-y-1 mt-1">
                      <Progress 
                        value={deadlineProgress.progress} 
                        className="h-1 bg-gradient-to-r from-blue-500/20 via-green-500/20 to-red-500/20 overflow-hidden"
                        indicatorClassName={cn(
                          "transition-all duration-500 h-full",
                          deadlineProgress.progress < 30 ? "bg-blue-500 opacity-40" :
                          deadlineProgress.progress < 60 ? "bg-green-500 opacity-40" :
                          deadlineProgress.progress < 90 ? "bg-red-500 opacity-40" :
                          "bg-red-500 opacity-100" 
                        )}
                      />
                      <div className="flex justify-between items-center text-[11px] font-bold uppercase tracking-tight text-white">
                        <span>{format(deadlineProgress.date, "dd/MM/yyyy", { locale: ptBR })}</span>
                        <span className={cn(deadlineProgress.isExpired ? "text-red-500" : "text-white")}>
                          {deadlineProgress.isExpired ? "Expirado" : `${Math.round(100 - deadlineProgress.progress)}%`}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              </AccordionTrigger>
            </div>

            <AccordionContent className="pl-[52px] pr-3 pb-3">
                <div className="flex flex-col gap-2 mb-3">
                  <div className="flex items-center justify-end gap-2 shrink-0 -mt-1">
                    <Switch 
                      checked={gravacaoCard}
                      onCheckedChange={handleToggleStatusColor}
                      className="scale-75 data-[state=checked]:bg-green-500"
                    />
                    <DropdownMenu>
                      <DropdownMenuTrigger asChild>
                        <Button variant="ghost" size="icon" className="h-7 w-7 rounded-full">
                          <MoreHorizontal className="h-3.5 w-3.5" />
                        </Button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end">
                        <DropdownMenuItem onSelect={() => onStartEdit(task)}>
                          <Edit className="mr-2 h-4 w-4" />
                          <span>Editar</span>
                        </DropdownMenuItem>
                        {task.status !== 'Pendente' && (
                          <DropdownMenuItem onClick={() => onStatusChange(task.id, 'Pendente')}>
                            <Clock className="mr-2 h-4 w-4" />
                            <span>Mover para Pendente</span>
                          </DropdownMenuItem>
                        )}
                        <DropdownMenuSeparator />
                        <AlertDialog>
                          <AlertDialogTrigger asChild>
                            <DropdownMenuItem className="text-destructive" onSelect={e => e.preventDefault()}>
                              <Trash2 className="mr-2 h-4 w-4" />
                              <span>Excluir Universal</span>
                            </DropdownMenuItem>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>Excluir de TODOS os grupos?</AlertDialogTitle>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
                              <AlertDialogAction onClick={handleDelete} className="bg-destructive hover:bg-destructive/90 rounded-full">Excluir</AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </div>

                  {/* -ml-10 compensa a coluna do arraste (pl-[52px] vs pr-3): margens laterais iguais (12px). */}
                  <div className="text-xs text-white font-normal break-words leading-relaxed -ml-10">
                    {mostrarSubCards ? (
                      <div className="flex flex-col items-center gap-2">
                        {(pedidosEstruturados as Pedido[]).map((p, i) => (
                          <PedidoSubCard
                            key={p.id}
                            task={task}
                            pedidoId={p.id}
                            gravacao={p.gravacao}
                            numero={i + 1}
                            disabled={isDraggingOverlay}
                            onToggle={(c) => handleTogglePedido(p.id, c)}
                            onSeparar={onSepararPedido ? (s) => onSepararPedido(task, p.id, s) : undefined}
                          >
                            <div className="whitespace-pre-wrap break-words">{p.texto}</div>
                          </PedidoSubCard>
                        ))}
                      </div>
                    ) : (
                      // Um pedido só (ou task sem `pedidos` = 1 implícito): mesmo sub-card, só exibição.
                      // Chave = chave do card; → / ← movem o card (mesmo onStatusChange do card).
                      <div className="flex flex-col items-center">
                        <PedidoSubCard
                          task={task}
                          pedidoId={pedidosEstruturados?.[0]?.id ?? task.id}
                          gravacao={gravacaoCard}
                          numero={1}
                          unico
                          disabled={isDraggingOverlay}
                          onToggle={handleToggleStatusColor}
                          onMover={(s) => onStatusChange(task.id, s)}
                        >
                          {pedidosEstruturados ? (
                            <div className="whitespace-pre-wrap break-words">{pedidosEstruturados[0].texto}</div>
                          ) : (
                            <PedidosDescription description={task.description} />
                          )}
                        </PedidoSubCard>
                      </div>
                    )}
                  </div>
                </div>
              
              <div className="border rounded-md bg-muted/20 mb-3">
                <Accordion type="single" collapsible className="w-full">
                  <AccordionItem value="details" className="border-b-0">
                    <AccordionTrigger className="p-2 justify-between text-[10px] text-muted-foreground hover:no-underline h-8">
                      Histórico & Tempos
                    </AccordionTrigger>
                    <AccordionContent className="p-2 pt-0">
                      <StatusHistory statusHistory={task.statusHistory} assignedUserId={task.assignedUserId} />
                    </AccordionContent>
                  </AccordionItem>
                </Accordion>
              </div>

              {deadlineProgress && task.status !== 'Finalizado' && (
                <div className="mb-4 p-4 border rounded-lg bg-card/40 flex items-center gap-5">
                  <div className="relative w-16 h-16 flex items-center justify-center shrink-0">
                    <svg className="w-full h-full transform rotate-[135deg]">
                      <defs>
                        <linearGradient id={`sphere-grad-${task.id}`} x1="0%" y1="0%" x2="100%" y2="0%">
                          <stop offset="0%" stopColor="#3b82f6" stopOpacity="0.2" />
                          <stop offset="50%" stopColor="#22c55e" stopOpacity="0.2" />
                          <stop offset="100%" stopColor="#ef4444" stopOpacity="0.2" />
                        </linearGradient>
                      </defs>
                      <circle
                        cx="32"
                        cy="32"
                        r={radius}
                        stroke={`url(#sphere-grad-${task.id})`}
                        strokeWidth="6"
                        fill="transparent"
                        strokeDasharray={`${arcLength} ${gapLength}`}
                        strokeLinecap="round"
                      />
                      <circle
                        cx="32"
                        cy="32"
                        r={radius}
                        stroke={getProgressStrokeColor(deadlineProgress.progress)}
                        strokeWidth="6"
                        strokeDasharray={`${(arcLength * deadlineProgress.progress) / 100} 1000`}
                        strokeLinecap="round"
                        fill="transparent"
                        className={cn(
                          "transition-all duration-500",
                          deadlineProgress.progress < 90 ? "opacity-40" : "opacity-100 animate-pulse"
                        )}
                      />
                    </svg>
                    <span className="absolute text-xs font-black text-white">
                      {Math.round(deadlineProgress.progress)}%
                    </span>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <span className="text-[10px] font-black uppercase tracking-tighter opacity-50">Prazo Limite</span>
                    <span className="text-xl font-black text-foreground">
                      {format(deadlineProgress.date, "dd/MM/yyyy", { locale: ptBR })}
                    </span>
                    <div className="flex items-center gap-1.5 text-[11px] font-bold text-muted-foreground">
                      <Clock className="h-3 w-3" />
                      <span>Até as 18:00</span>
                    </div>
                  </div>
                </div>
              )}

              <div className="flex flex-col gap-2">
                <div className="flex items-center justify-between">
                  <UserDisplay userId={task.assignedUserId} />
                </div>
                
                {nextStatus && (
                  <Button variant="outline" size="sm" onClick={() => onStatusChange(task.id, nextStatus)} className="h-8 text-xs font-semibold rounded-full">
                    {buttonText}
                    <ArrowRight className="ml-1.5 h-3 w-3" />
                  </Button>
                )}

                {task.status === 'Finalizado' && isOwner && (
                  <AlertDialog>
                      <AlertDialogTrigger asChild>
                        <Button variant="default" size="sm" className="h-8 text-xs bg-green-600 hover:bg-green-700 rounded-full">
                              <Archive className="mr-1.5 h-3.5 w-3.5" />
                              Arquivar Universal
                          </Button>
                      </AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader>
                          <AlertDialogTitle>Arquivar e remover de todos os grupos?</AlertDialogTitle>
                        </AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel className="rounded-full">Cancelar</AlertDialogCancel>
                          <AlertDialogAction onClick={handleArchiveTask} className="bg-primary rounded-full">Confirmar</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                )}
              </div>
            </AccordionContent>
          </AccordionItem>
        </Accordion>
      </Card>
    </div>
  );
}
