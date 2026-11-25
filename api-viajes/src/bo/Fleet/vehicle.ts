/**
 * Tipos y traducción del vehículo compartidos por los BO del subsistema Fleet.
 *
 * Vive en `bo/Fleet/` (mismo patrón que `bo/Security/rbac-policy.ts` o
 * `bo/Session/lockout.ts` de `auth-service`): `Conductor` y `Vehiculo` comparten
 * la forma de `VehicleItem` y la traducción del enum sin acoplarse entre sí
 * (Art. 4.4). El SQL siempre recibe/entrega el valor del enum de la BD
 * (`CARRO`|`MOTO`|`CAMIONETA`).
 */

/** Tipo de vehículo expuesto en la API (Art. 4.4). */
export type VehicleType = 'CAR' | 'MOTORCYCLE' | 'PICKUP';

/** Un vehículo, en inglés `camelCase` (Art. 4.4). */
export interface VehicleItem {
  readonly id: string;
  readonly driverId: string;
  readonly brand: string;
  readonly model: string;
  readonly year: number;
  readonly plate: string;
  readonly color: string;
  readonly vehicleType: VehicleType;
  readonly isActive: boolean;
  readonly createdAt: string;
  readonly updatedAt: string;
}

/** API → enum de la BD (`tipo_vehiculo_enum`). */
const TIPO_A_BD: Record<VehicleType, string> = {
  CAR: 'CARRO',
  MOTORCYCLE: 'MOTO',
  PICKUP: 'CAMIONETA',
};

/** Enum de la BD (`tipo_vehiculo_enum`) → API. */
const TIPO_A_API: Record<string, VehicleType> = {
  CARRO: 'CAR',
  MOTO: 'MOTORCYCLE',
  CAMIONETA: 'PICKUP',
};

/** Traduce el tipo de la API al valor del enum de la BD. */
export const toDbVehicleType = (value: VehicleType): string => TIPO_A_BD[value];

/** Traduce el enum de la BD al tipo de la API (el enum garantiza un valor válido). */
export const toApiVehicleType = (value: string): VehicleType => TIPO_A_API[value] ?? 'CAR';
