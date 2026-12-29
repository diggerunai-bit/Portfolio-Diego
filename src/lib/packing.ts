import type { Trip } from './types';
import { nights } from './budget';

export function packingTemplates(trip: Trip): { group: string; items: string[] }[] {
  const n = nights(trip);
  const mudas = n ? Math.min(n + 1, 8) : 5;
  return [
    {
      group: 'Documentos',
      items: ['DNI o pasaporte', 'Tarjetas y algo de efectivo', 'Seguro de viaje', 'Tarjeta sanitaria', 'Copias de las reservas', 'Carné de conducir'],
    },
    {
      group: 'Ropa',
      items: [`Ropa interior (${mudas})`, `Calcetines (${mudas})`, `Camisetas (${Math.min(mudas, 6)})`, 'Pantalones', 'Chaqueta o sudadera', 'Calzado cómodo', 'Pijama'],
    },
    { group: 'Aseo', items: ['Cepillo y pasta de dientes', 'Desodorante', 'Champú y gel (menos de 100 ml)', 'Protector solar', 'Peine'] },
    { group: 'Electrónica', items: ['Cargador del móvil', 'Batería externa', 'Auriculares', 'Adaptador de enchufe', 'Cámara'] },
    { group: 'Salud', items: ['Medicación habitual', 'Botiquín básico', 'Analgésico', 'Tiritas'] },
    { group: 'Playa', items: ['Bañador', 'Toalla', 'Chanclas', 'Gafas de sol', 'Gorra'] },
    { group: 'Frío', items: ['Abrigo', 'Guantes', 'Gorro y bufanda', 'Ropa térmica', 'Botas'] },
  ];
}
