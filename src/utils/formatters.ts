/**
 * Utilitários de formatação para exibição dinâmica de distâncias, durações e valores numéricos.
 */

/**
 * Retorna o valor e a unidade separados para estilização perfeita nos cards
 * @param distanciaKm Distância em quilômetros (ex: 0.71 ou 1.22)
 */
export function formatarDistanciaDisplay(distanciaKm: number | null | undefined): { valor: string; unidade: string; textoCompleto: string } {
  const km = Number(distanciaKm) || 0;
  const metros = Math.round(km * 1000);

  if (metros < 1000) {
    return {
      valor: `${metros}`,
      unidade: 'metros',
      textoCompleto: `${metros} metros`
    };
  }

  const kmFormatado = km.toFixed(2);
  return {
    valor: kmFormatado,
    unidade: 'km',
    textoCompleto: `${kmFormatado} km`
  };
}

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
  const km = unidadeOrigem === 'km' ? valor : valor / 1000;
  return formatarDistanciaDisplay(km).textoCompleto;
}

/**
 * Retorna partes separadas (valor e unidade) para exibição estilizada em cards (ex: valor em destaque e legenda ao lado)
 */
export function obterPartesDistanciaLegivel(
  distanciaKmOuM: number | null | undefined,
  unidadeOrigem: 'km' | 'm' = 'km'
): { valor: string; unidade: string } {
  if (distanciaKmOuM === null || distanciaKmOuM === undefined || isNaN(Number(distanciaKmOuM))) {
    return { valor: '0', unidade: 'metros' };
  }

  const valor = Number(distanciaKmOuM);
  const km = unidadeOrigem === 'km' ? valor : valor / 1000;
  const display = formatarDistanciaDisplay(km);
  return {
    valor: display.valor,
    unidade: display.unidade
  };
}
