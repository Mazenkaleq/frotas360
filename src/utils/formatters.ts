/**
 * Utilitários de formatação para exibição dinâmica de distâncias, durações e valores numéricos.
 */

/**
 * Formata distância de forma legível e dinâmica:
 * - Se menor que 1.000 metros (1 km), retorna o valor nominal inteiro em metros (ex: "710 metros").
 * - Se maior ou igual a 1 km, retorna o valor com 2 casas decimais em quilômetros (ex: "1.22 km").
 */
export function formatarDistanciaLegivel(
  distanciaKmOuM: number | null | undefined,
  unidadeOrigem: 'km' | 'm' = 'km'
): string {
  if (distanciaKmOuM === null || distanciaKmOuM === undefined || isNaN(Number(distanciaKmOuM))) {
    return '0 metros';
  }

  const valor = Number(distanciaKmOuM);
  const distanciaEmMetros = unidadeOrigem === 'km'
    ? Math.round(valor * 1000)
    : Math.round(valor);

  if (distanciaEmMetros < 1000) {
    return `${distanciaEmMetros} metros`;
  }

  const distanciaKm = (distanciaEmMetros / 1000).toFixed(2);
  return `${distanciaKm} km`;
}

/**
 * Retorna partes separadas (valor e unidade) para exibição estilizada em cards (ex: valor em destaque e legenda ao lado)
 */
export function obterPartesDistanciaLegivel(
  distanciaKmOuM: number | null | undefined,
  unidadeOrigem: 'km' | 'm' = 'km'
): { valor: string; unidade: 'metros' | 'km' } {
  if (distanciaKmOuM === null || distanciaKmOuM === undefined || isNaN(Number(distanciaKmOuM))) {
    return { valor: '0', unidade: 'metros' };
  }

  const valor = Number(distanciaKmOuM);
  const distanciaEmMetros = unidadeOrigem === 'km'
    ? Math.round(valor * 1000)
    : Math.round(valor);

  if (distanciaEmMetros < 1000) {
    return {
      valor: String(distanciaEmMetros),
      unidade: 'metros'
    };
  }

  return {
    valor: (distanciaEmMetros / 1000).toFixed(2),
    unidade: 'km'
  };
}
