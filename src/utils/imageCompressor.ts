/**
 * Utilitário de Compressão de Imagens ultra-leve com HTML Canvas
 * Converte imagens para WebP 240x240 com corte central (cover),
 * gerando DataURLs Base64 compactas (8KB - 15KB) para gravação direta no Cloudflare D1.
 */

export interface CompressImageOptions {
  maxWidth?: number;
  maxHeight?: number;
  quality?: number;
  format?: 'image/webp' | 'image/jpeg' | 'image/png';
}

/**
 * Comprime e redimensiona uma imagem para formato quadrado com corte central.
 * @param file Arquivo de imagem (File ou Blob)
 * @param options Configurações de dimensão, qualidade e formato
 * @returns Promise com string DataURL Base64
 */
export async function compressImage(
  file: File | Blob,
  options: CompressImageOptions = {}
): Promise<string> {
  const {
    maxWidth = 240,
    maxHeight = 240,
    quality = 0.75,
    format = 'image/webp'
  } = options;

  return new Promise((resolve, reject) => {
    // Validação básica do tipo MIME
    if (!file.type.startsWith('image/')) {
      return reject(new Error('O arquivo selecionado não é uma imagem válida.'));
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      try {
        URL.revokeObjectURL(objectUrl);

        const canvas = document.createElement('canvas');
        canvas.width = maxWidth;
        canvas.height = maxHeight;

        const ctx = canvas.getContext('2d');
        if (!ctx) {
          return reject(new Error('Não foi possível obter o contexto 2D do Canvas.'));
        }

        // Habilita interpolação de alta qualidade
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';

        // Cálculo de corte centralizado (object-fit: cover)
        const srcW = img.naturalWidth || img.width;
        const srcH = img.naturalHeight || img.height;

        const targetAspect = maxWidth / maxHeight;
        const srcAspect = srcW / srcH;

        let renderW = srcW;
        let renderH = srcH;
        let sx = 0;
        let sy = 0;

        if (srcAspect > targetAspect) {
          // Imagem mais larga que o destino -> corta as laterais
          renderW = srcH * targetAspect;
          sx = (srcW - renderW) / 2;
        } else {
          // Imagem mais alta que o destino -> corta topo/base
          renderH = srcW / targetAspect;
          sy = (srcH - renderH) / 2;
        }

        // Desenha a fatia recortada no canvas redimensionado
        ctx.drawImage(
          img,
          sx,
          sy,
          renderW,
          renderH,
          0,
          0,
          maxWidth,
          maxHeight
        );

        // Exporta em WebP com qualidade 0.75
        let dataUrl = canvas.toDataURL(format, quality);

        // Fallback caso o navegador não suporte toDataURL webp
        if (!dataUrl.startsWith('data:image/webp') && format === 'image/webp') {
          dataUrl = canvas.toDataURL('image/jpeg', quality);
        }

        resolve(dataUrl);
      } catch (err) {
        reject(err);
      }
    };

    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Erro ao decodificar a imagem selecionada.'));
    };

    img.src = objectUrl;
  });
}

export const imageCompressor = {
  compress: compressImage
};
