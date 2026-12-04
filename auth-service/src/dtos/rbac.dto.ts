import { z } from 'zod';

/**
 * Contrato de las acciones de administración del RBAC (spec 006, Art. 3.6).
 * Inglés `camelCase` (Art. 4.4). Una `action` sin esquema no se ejecuta.
 */
const NAME = /^[A-Za-z0-9]+$/;
const ACTION = /^[A-Z][A-Z0-9_]*$/;
const PROFILE_NAME = /^[A-Za-z][A-Za-z0-9]{2,49}$/;
const positiveInt = z.coerce.number().int().positive();

export const rbacActionSchemas = {
  LIST_SUBSYSTEMS: z.strictObject({}),
  LIST_ACTIONS: z.strictObject({
    subsystem: z.string().regex(NAME).max(60).optional(),
    className: z.string().regex(NAME).max(80).optional(),
  }),
  LIST_PROFILES: z.strictObject({}),
  CREATE_PROFILE: z.strictObject({
    name: z.string().regex(PROFILE_NAME),
    description: z.string().max(200).optional(),
    templateProfileId: positiveInt.optional(),
  }),
  EDIT_PROFILE: z.strictObject({
    profileId: positiveInt,
    name: z.string().regex(PROFILE_NAME),
    description: z.string().max(200).optional(),
  }),
  SET_PROFILE_ACTIVE: z.strictObject({ profileId: positiveInt, active: z.boolean() }),
  LIST_PERMISSIONS: z.strictObject({ profileId: positiveInt }),
  GRANT_PERMISSION: z.strictObject({
    profileId: positiveInt,
    action: z.string().regex(ACTION).max(80),
  }),
  REVOKE_PERMISSION: z.strictObject({
    profileId: positiveInt,
    action: z.string().regex(ACTION).max(80),
  }),
  ACTIVATE_MY_PROFILE: z.union([
    z.strictObject({ profileId: positiveInt }),
    z.strictObject({ profileName: z.string().regex(PROFILE_NAME) }),
  ]),
  DEACTIVATE_MY_PROFILE: z.union([
    z.strictObject({ profileId: positiveInt }),
    z.strictObject({ profileName: z.string().regex(PROFILE_NAME) }),
  ]),
  SET_USER_PROFILES: z.strictObject({
    userId: z.uuid(),
    profileIds: z
      .array(positiveInt)
      .min(1)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'profileIds no puede tener duplicados',
      }),
  }),
  LIST_USER_PROFILES: z.strictObject({ userId: z.uuid() }),
} as const;
