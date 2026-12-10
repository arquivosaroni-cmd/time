"use client";

import { createContext, useContext } from "react";

// Onde o card arrastado vai entrar ao soltar: acima (`depois: false`) ou abaixo (`depois: true`)
// do card `overId`. Calculado no task-board pelo ponteiro; o mesmo cálculo decide a gravação no drop,
// então a linha azul mostra exatamente a posição gravada. `null` = sem linha (ordem automática,
// juntar pedidos ou drop que não faz nada).
export type AlvoArrasto = { overId: string; depois: boolean } | null;

export const AlvoArrastoContext = createContext<AlvoArrasto>(null);

export const useAlvoArrasto = () => useContext(AlvoArrastoContext);
