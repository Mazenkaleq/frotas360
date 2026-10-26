/**
 * Utilitário de Codificação e Decodificação de Polyline (Google Encoded Polyline Algorithm)
 * Utilizado para compactar trajetos Leaflet [lat, lng] em strings únicas de alta densidade
 */

export function encodePolyline(points: [number, number][], precision: number = 5): string {
  const factor = Math.pow(10, precision);
  let output = '';
  let latPrev = 0;
  let lngPrev = 0;

  for (const [lat, lng] of points) {
    const latInt = Math.round(lat * factor);
    const lngInt = Math.round(lng * factor);
    output += encodeSignedNumber(latInt - latPrev);
    output += encodeSignedNumber(lngInt - lngPrev);
    latPrev = latInt;
    lngPrev = lngInt;
  }
  return output;
}

export function decodePolyline(str: string, precision: number = 5): [number, number][] {
  const factor = Math.pow(10, precision);
  const coordinates: [number, number][] = [];
  let index = 0;
  let lat = 0;
  let lng = 0;

  while (index < str.length) {
    let result = 0;
    let shift = 0;
    let byte: number;
    do {
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dlat = (result & 1) ? ~(result >> 1) : (result >> 1);
    lat += dlat;

    result = 0;
    shift = 0;
    do {
      byte = str.charCodeAt(index++) - 63;
      result |= (byte & 0x1f) << shift;
      shift += 5;
    } while (byte >= 0x20);
    const dlng = (result & 1) ? ~(result >> 1) : (result >> 1);
    lng += dlng;

    coordinates.push([lat / factor, lng / factor]);
  }
  return coordinates;
}

function encodeSignedNumber(num: number): string {
  let sgn_num = num < 0 ? ~(num << 1) : (num << 1);
  let encodeString = '';
  while (sgn_num >= 0x20) {
    encodeString += String.fromCharCode((0x20 | (sgn_num & 0x1f)) + 63);
    sgn_num >>= 5;
  }
  encodeString += String.fromCharCode(sgn_num + 63);
  return encodeString;
}
