import path from 'node:path';
import { z } from 'zod';

/** Los documentos legales que la app trae dentro (los escribe scripts/legal.mjs). */
export const LegalDocSchema = z.enum(['license', 'thirdParty', 'chromium']);
export type LegalDoc = z.infer<typeof LegalDocSchema>;

const FILES: Record<LegalDoc, string> = {
  license: 'LICENSE.txt',
  thirdParty: 'THIRD_PARTY_LICENSES.txt',
  chromium: 'LICENSES.chromium.html',
};

/**
 * Dónde está cada documento: en la app instalada, en Resources/legal; en
 * desarrollo, en build/legal (npm run licenses). Solo estos tres nombres
 * fijos: la ventana no puede pedir abrir ninguna otra ruta.
 */
export function legalFile(
  doc: LegalDoc,
  where: { isPackaged: boolean; resourcesPath: string; appPath: string },
): string {
  const dir = where.isPackaged
    ? path.join(where.resourcesPath, 'legal')
    : path.join(where.appPath, 'build', 'legal');
  return path.join(dir, FILES[doc]);
}
