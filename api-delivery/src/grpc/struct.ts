/**
 * Puente entre JSON y `google.protobuf.Struct` (spec 001, Art. 4.1). Proto-loader
 * usa el wire format `fields.<clave>.<kind>Value`; se aísla aquí para que los
 * handlers no conozcan el detalle. Los importes ya son cadenas decimales en
 * JSON, por lo que cruzan el RPC sin perder precisión.
 */

export interface StructValue {
  fields: Record<string, ProtoValue>;
}

export interface ProtoValue {
  nullValue?: number;
  numberValue?: number;
  stringValue?: string;
  boolValue?: boolean;
  structValue?: StructValue;
  listValue?: { values: ProtoValue[] };
}

const esObjeto = (valor: unknown): valor is Record<string, unknown> =>
  typeof valor === 'object' && valor !== null && !Array.isArray(valor);

/** JSON → `google.protobuf.Struct`. Todo lo que no sea objeto queda vacío. */
export const toStruct = (valor: unknown): StructValue => {
  const fields: Record<string, ProtoValue> = {};
  if (esObjeto(valor)) {
    for (const [clave, entry] of Object.entries(valor)) {
      fields[clave] = toValue(entry);
    }
  }
  return { fields };
};

const toValue = (valor: unknown): ProtoValue => {
  if (valor === null || valor === undefined) return { nullValue: 0 };
  if (typeof valor === 'string') return { stringValue: valor };
  if (typeof valor === 'boolean') return { boolValue: valor };
  if (typeof valor === 'number') return { numberValue: valor };
  if (Array.isArray(valor)) return { listValue: { values: valor.map(toValue) } };
  return { structValue: toStruct(valor) };
};

/** `google.protobuf.Struct` → JSON. Un mensaje ausente se lee como `{}`. */
export const fromStruct = (mensaje: StructValue | undefined): Record<string, unknown> => {
  const fields = mensaje?.fields ?? {};
  return Object.fromEntries(
    Object.entries(fields).map(([clave, valor]) => [clave, fromValue(valor)]),
  );
};

const fromValue = (valor: ProtoValue): unknown => {
  if (valor.stringValue !== undefined) return valor.stringValue;
  if (valor.numberValue !== undefined) return valor.numberValue;
  if (valor.boolValue !== undefined) return valor.boolValue;
  if (valor.structValue !== undefined) return fromStruct(valor.structValue);
  if (valor.listValue !== undefined) return valor.listValue.values.map(fromValue);
  return null;
};
