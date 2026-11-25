/** Llave de permiso `Subsistema_Clase_metodo_perfilId` (Art. 3.3). */
export const permissionKey = (
  subsistema: string,
  clase: string,
  metodo: string,
  perfilId: number,
): string => `${subsistema}_${clase}_${metodo}_${perfilId}`;
