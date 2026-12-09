"use client";

import { Fragment } from "react";
import { separarPedidos } from "@/lib/pedidos";

type Props = {
  description?: string;
  empty?: string;
};

// Mostra a descrição; se tiver blocos "PEDIDO N", separa cada um (título destacado + divisor).
export default function PedidosDescription({ description, empty = "Sem descrição." }: Props) {
  const agrupada = separarPedidos(description);
  if (!agrupada) {
    return <div className="whitespace-pre-wrap break-words">{description || empty}</div>;
  }
  return (
    <div className="flex flex-col gap-0 break-words">
      {agrupada.antes && <div className="whitespace-pre-wrap mb-2 opacity-80">{agrupada.antes}</div>}
      {agrupada.blocos.map((b, i) => (
        <Fragment key={i}>
          {i > 0 && <hr className="my-3 border-t border-muted-foreground/40" />}
          <div className="text-[11px] font-black uppercase tracking-wider text-primary mb-1">{b.titulo}</div>
          <div className="whitespace-pre-wrap">{b.corpo}</div>
        </Fragment>
      ))}
    </div>
  );
}
