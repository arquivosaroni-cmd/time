# MAPA — projeto time

App "Time": quadro Kanban colaborativo de tarefas por grupo de trabalho. Next.js 15 (TypeScript, Tailwind, shadcn/ui, dnd-kit, PWA) + Firebase Auth + Firestore. Criado no Firebase Studio (o usuário também edita por lá).

## Estrutura
- `src/app/` — rotas (App Router): `page.tsx` (quadro), `(auth)/login`, `(auth)/signup`, `workgroups`, `profile`, `history`, `layout.tsx`.
- `src/components/` — telas e peças: `task-board`, `task-column`, `task-card` (card + detalhe expandido), `task-create-dialog`/`create-task-form`, `task-edit-dialog`/`edit-task-form`, `status-history`, `header`, grupos (`create-/edit-workgroup-*`, `manage-members-dialog`), `pedidos-description` (exibição dos blocos PEDIDO N). `ui/` = shadcn.
- `src/lib/` — `types.ts` (modelo), `utils.ts`, `data.ts`, `pedidos.ts` (parser só de exibição dos blocos PEDIDO N), `ordem.ts` (ordem das tasks na coluna).
- `src/firebase/` — provider, hooks `use-collection`/`use-doc`, login não bloqueante, updates não bloqueantes, notificações (FCM), erros.
- `src/hooks/` — workgroup selecionado, PWA, mobile, toast.
- `src/ai/` — genkit (não é o caminho principal).
- `functions/` — Cloud Functions (`functions/src/index.ts`; há também uma cópia em `src/functions/src/index.ts`).
- `firestore.rules` (raiz) — regras. Existe também `src/firestore.rules`.

## Modelo de dados (Firestore)
- `workgroups/{wg}/tasks/{id}` — `ServiceTask` (src/lib/types.ts): `id`, `workGroupId`, `title`, `description`, `status` (`Pendente` | `Em Produção` | `Finalizado`), `assignedUserId`, `createdAt`, `statusHistory[]` (`status`, `timestamp`, `userId`), `correlationId?`, `archivedAt?`, `isPriority?`, `priorityAt?`, `deadlineAt?`, `position?` (legado, não usado na exibição), `ordemManual?`, `deadlineNotificationSent?`, `showStatusColor?`.
- Ordem na coluna (`src/lib/ordem.ts`): bloco prioritário, depois o resto; em cada bloco, automática (dia do prazo em America/Sao_Paulo, sem prazo no fim; no mesmo dia chave verde primeiro; depois horário do prazo e criação). Arrastar dentro da coluna grava `ordemManual` (índice absoluto no bloco) e a task fica ali. Mudança de status (`handleStatusChange` em `task-board`) apaga `ordemManual`, salvo se a task foi solta sobre um card da coluna nova (fica naquela posição); nos dois blocos (origem e destino) os outros cards manuais regravam o índice visível (`indicesManuais`/`inserirAuto`) para não pularem de vizinho. A ordem é calculada no `task-board` com a coluna inteira e só depois filtrada pela pesquisa (`task-column` não reordena).
- Arrasto (`task-board`): detecção pelo ponteiro (`deteccaoPeloPonteiro`: card sob o ponteiro na coluna sob o ponteiro; vão entre cards = card mais próximo; abaixo do último = coluna/ordem automática). `calcularAlvo` decide acima/abaixo do card pelo ponteiro e alimenta a linha azul (`arrasto-alvo.tsx`, contexto lido pelo `task-card`) e a gravação no drop (mesmo cálculo). Os cards não se deslocam durante o arrasto (`semDeslocamento` em `task-column`). O card do `DragOverlay` fica num `DndContext` próprio (usa o mesmo id do original). Só um layout (abas no celular ou grade ≥1024px) é montado por vez.
- Contadores do topo (abas no celular, badge da coluna) somam pedidos: `contarPedidos` (N itens em `pedidos` = N; sem `pedidos` = 1).
- `correlationId` liga as cópias da mesma tarefa em vários workgroups (excluir/arquivar "universal" busca por ele em todos os grupos do usuário; sem ele usa o próprio `id`).
- `archived_tasks/{workGroupId}_{taskId}` — tarefas arquivadas (cópia + `archivedAt`).
- `users/{uid}` (`UserProfile`), `workgroups/{id}` (`WorkGroup`), memberships (`WorkGroupMembership`, `UserWorkgroupMembership`).

## Pedidos agrupados (escritos pelo backend `pedidos-trofeus`)
O backend (`/root/projetos/pedidos-trofeus/app/blocos.py`) junta pedidos do mesmo cliente numa task só. Formato da `description` com 2+ pedidos:
```
Quantidade total (todos os pedidos): N      <- cabeçalho opcional (+ outras linhas "antes")

PEDIDO 1
<corpo do pedido 1>

PEDIDO 2
<corpo do pedido 2>
```
- Marca = linha que, sem espaços nas pontas, é exatamente `PEDIDO <número>`. Com um pedido só, a descrição volta ao formato simples (sem `PEDIDO 1`).
- O backend relê a descrição atual e regrava só o bloco do pedido; se os blocos não batem com sua tabela, não grava. **Não alterar o texto salvo**: a exibição (`src/lib/pedidos.ts`, `pedidos-description.tsx`) só formata na tela. Editar à mão na textarea é permitido, mas quebrar as marcas pode fazer o backend parar de atualizar a task.

## Pedidos estruturados (contrato `/root/co/contratos/time-pedidos-estruturados.md`)
- Campos `pedidos[]` (`id`, `texto`, `criadoEm`, `gravacao`) e `pedidoIds[]` na task; `description` e `showStatusColor` são derivados (`camposDerivados` em `src/lib/pedidos.ts`, que também tem `chaveTitulo` = normalização do backend).
- `src/lib/pedidos-ops.ts`: `juntarTasks`, `separarPedido`, `acharMesmoTitulo` (só no workgroup atual; origem arquivada em `archived_tasks`).
- Card com `pedidos` ≥2 mostra sub-cards (`PedidoSubCard` em `task-card.tsx`) arrastáveis (id `pedido:<task>:<pedido>`) + menu "Separar pedido →". Card de 1 pedido (ou sem `pedidos`) mostra o mesmo sub-card em modo `unico` (só o texto: sem rótulo PEDIDO 1, chave, → / ←, arraste ou menu; a faixa segue a chave do card). Sub-cards centralizados (`-ml-10`); interior nas cores neutras (`bg-muted/20`, rótulo `text-primary`); só a faixa lateral acesa (gravação) usa a cor da coluna (`subCardFaixa`). Juntar: arrastar sobre card de mesmo título/coluna (confirma, `task-board`), mudar de coluna (automático) e Nova tarefa em Pendente com título existente (`task-create-dialog`).
- Chave verde do card (`gravacaoDoCard`, `showStatusColor`): acesa se QUALQUER pedido tem gravação; ligar/desligar a chave do card liga/desliga todos (contrato v1.1).
- Task sem `pedidos` = 1 pedido implícito; só ganha `pedidos` ao juntar/separar.

## Publicação
- Push na `main` → Firebase App Hosting publica o app (`apphosting.yaml`). Tratar todo push na `main` como produção.
- Cloud Functions e `firestore.rules` NÃO sobem com o push: o usuário roda `firebase deploy`.

## Verificação local (celular, sem navegador)
`npm --prefix /root/projetos/time ci --ignore-scripts` (uma vez) e `node_modules/.bin/tsc -p . --noEmit`. Não rodar `next build`/`next dev`.
