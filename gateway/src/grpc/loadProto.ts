import { fileURLToPath } from 'node:url';
import * as grpc from '@grpc/grpc-js';
import * as protoLoader from '@grpc/proto-loader';

export interface LoadedProto {
  readonly packageDefinition: protoLoader.PackageDefinition;
  readonly serviceDefinition: grpc.ServiceDefinition;
  readonly clientConstructor: grpc.ServiceClientConstructor;
}

const OPTIONS: protoLoader.Options = {
  keepCase: true,
  longs: Number,
  enums: Number,
  defaults: true,
  oneofs: true,
};

/** Carga en runtime una copia de solo lectura del proto de un servicio. */
export const loadProto = (
  relativePath: string,
  packagePath: readonly string[],
  serviceName: string,
): LoadedProto => {
  const fileName = fileURLToPath(new URL(relativePath, import.meta.url));
  const packageDefinition = protoLoader.loadSync(fileName, OPTIONS);
  const loaded = grpc.loadPackageDefinition(packageDefinition) as Record<string, unknown>;
  let nivel: unknown = loaded;
  for (const segmento of packagePath) {
    nivel = (nivel as Record<string, unknown>)[segmento];
  }
  const clientConstructor = (nivel as Record<string, grpc.ServiceClientConstructor>)[serviceName];
  if (clientConstructor === undefined) {
    throw new Error('servicio gRPC no encontrado en el proto: ' + serviceName);
  }
  return {
    packageDefinition,
    serviceDefinition: clientConstructor.service,
    clientConstructor,
  };
};
