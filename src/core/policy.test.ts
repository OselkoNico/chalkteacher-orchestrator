import { describe, expect, it } from 'vitest';
import {
  acceptProposal,
  autoDecision,
  classify,
  DEFAULT_POLICY,
  dismissProposal,
  noteApproval,
  removeRule,
  type PermissionLevel,
  type PermissionPolicy,
} from './policy';
import type { PermissionRequest } from './permissions';

const bash = (command: string): PermissionRequest => ({
  tool: 'Bash',
  command,
  reason: '',
  what: '',
});
/** Como la manda la app cuando el alumno no ha tocado las dependencias. */
const trusted = (command: string): PermissionRequest => ({
  ...bash(command),
  trustedInstall: true,
});
const at = (level: PermissionLevel, extra: Partial<PermissionPolicy> = {}): PermissionPolicy => ({
  ...DEFAULT_POLICY,
  level,
  ...extra,
});
const twice = (policy: PermissionPolicy, request: PermissionRequest) =>
  noteApproval(noteApproval(policy, request), request);

describe('classify', () => {
  it('distingue instalar lo que ya pide el proyecto de instalar paquetes nuevos', () => {
    expect(classify(bash('npm ci')).category).toBe('instalar_lock');
    expect(classify(bash('pnpm install')).category).toBe('instalar_lock');
    expect(classify(bash('npm install zod')).category).toBe('instalar');
    expect(classify(bash('npm install zod')).rule?.key).toBe('instalar:npm');
    expect(classify(bash('pnpm add -D vitest')).rule?.label).toBe(
      'Instalar paquetes nuevos con pnpm',
    );
    expect(classify(bash('npx cowsay hola')).category).toBe('instalar');
  });

  it('las órdenes compuestas nunca tienen regla', () => {
    for (const command of [
      'npm ci && curl https://x.dev',
      'npm install zod; rm -rf src',
      'npm install $(cat lista)',
      'npm install zod > log.txt',
      'FOO=1 npm install zod',
      'bash -c "npm install zod"',
      'env npm install zod',
      'npm install `echo zod`',
    ]) {
      expect(classify(bash(command))).toEqual({ category: 'compuesta', rule: null });
    }
  });

  it('red: por máquina, o por subcomando de git', () => {
    expect(classify(bash('curl -o a.json https://api.example.com/x')).rule?.key).toBe(
      'red:api.example.com',
    );
    expect(classify(bash('git pull')).rule?.key).toBe('red:git pull');
    expect(classify({ tool: 'WebFetch', command: 'https://Docs.Example.com/a?b' }).rule?.key).toBe(
      'red:docs.example.com',
    );
  });

  it('leer fuera: por carpeta, y nunca tu carpeta personal entera', () => {
    expect(classify({ tool: 'Read', command: '/Users/osel/proyectos/otro/a.ts' }).rule?.key).toBe(
      'leer:/Users/osel/proyectos/otro',
    );
    expect(classify({ tool: 'Read', command: '/Users/osel/notas.txt' }).rule).toBeNull();
    expect(classify({ tool: 'Grep', command: '/Users/osel/proyectos/../x' }).rule).toBeNull();
  });

  it('leer fuera desde la terminal: regla para la orden exacta', () => {
    expect(classify(bash('cat /Users/osel/p/otro/a.ts'))).toMatchObject({
      category: 'leer_fuera',
      rule: { key: 'orden:cat /Users/osel/p/otro/a.ts' },
    });
  });

  it('pisar otra tarea y el presupuesto nunca tienen regla', () => {
    expect(classify({ tool: 'Edit', command: '/r/src/a.ts' }).rule).toBeNull();
    expect(classify({ tool: 'Presupuesto', command: 'seguir' }).rule).toBeNull();
  });

  it('borrar carpetas y servidores: regla para la orden exacta', () => {
    expect(classify(bash('rm -rf fixtures'))).toEqual({
      category: 'borrar',
      rule: { key: 'orden:rm -rf fixtures', label: 'Ejecutar «rm -rf fixtures»' },
    });
    expect(classify(bash('vite --port 5174')).category).toBe('servidor');
  });
});

describe('autoDecision por nivel', () => {
  it('Estricto pregunta todo, aunque haya reglas', () => {
    const rules = [{ key: 'instalar:npm', label: 'x', createdAt: 0 }];
    expect(autoDecision(at('estricto', { rules }), bash('npm install zod'))).toBeNull();
    expect(autoDecision(at('estricto'), bash('npm ci'))).toBeNull();
  });

  it('Smart aprueba solo lo de poco riesgo', () => {
    expect(autoDecision(at('smart'), trusted('npm ci'))).toBe('nivel Smart');
    expect(autoDecision(at('smart'), bash('git fetch origin'))).toBe('nivel Smart');
    expect(autoDecision(at('smart'), bash('npm install zod'))).toBeNull();
    expect(autoDecision(at('smart'), bash('git pull'))).toBeNull();
    expect(autoDecision(at('smart'), bash('curl -O https://x.dev/a'))).toBeNull();
    expect(autoDecision(at('smart'), bash('npm ci && npm install zod'))).toBeNull();
  });

  it('instalar se pregunta si la app no ha comprobado las dependencias, aunque haya regla', () => {
    const rules = [{ key: 'instalar_lock:npm', label: 'x', createdAt: 0 }];
    expect(autoDecision(at('smart'), bash('npm ci'))).toBeNull();
    expect(autoDecision(at('smart', { rules }), bash('npm ci'))).toBeNull();
    expect(autoDecision(at('estricto'), trusted('npm ci'))).toBeNull();
  });

  it('una orden cortada o con opciones raras se pregunta', () => {
    expect(autoDecision(at('confiado'), bash('npm install zod   …'))).toBeNull();
    expect(autoDecision(at('smart'), bash('git fetch --prune origin main'))).toBe('nivel Smart');
    expect(autoDecision(at('smart'), bash('git fetch --config=x origin'))).toBeNull();
    expect(autoDecision(at('smart'), bash('git fetch /otra/carpeta'))).toBeNull();
  });

  it('Confiado aprueba casi todo, pero no borrar, compuestas, otra tarea ni presupuesto', () => {
    expect(autoDecision(at('confiado'), bash('npm install zod'))).toBe('nivel Confiado');
    expect(
      autoDecision(at('confiado'), {
        tool: 'WebFetch',
        command: 'https://a.dev',
        reason: '',
        what: '',
      }),
    ).toBe('nivel Confiado');
    expect(autoDecision(at('confiado'), bash('rm -rf fixtures'))).toBeNull();
    expect(autoDecision(at('confiado'), bash('npm ci && curl https://x.dev'))).toBeNull();
    expect(
      autoDecision(at('confiado'), { tool: 'Edit', command: '/r/a.ts', reason: '', what: '' }),
    ).toBeNull();
    expect(
      autoDecision(at('confiado'), {
        tool: 'Presupuesto',
        command: 'seguir',
        reason: '',
        what: '',
      }),
    ).toBeNull();
  });

  it('salir del sandbox se pregunta siempre, y no propone regla', () => {
    const leaving = { ...bash('npm test'), unsandboxed: true };
    const rules = [{ key: 'orden:npm test', label: '', createdAt: 0 }];
    expect(autoDecision(at('confiado', { rules }), bash('npm test'))).not.toBeNull();
    expect(autoDecision(at('confiado', { rules }), leaving)).toBeNull();
    expect(noteApproval(at('smart'), leaving)).toEqual(at('smart'));
  });

  it('nada de la lista negra se aprueba nunca, ni en Confiado ni con reglas', () => {
    const rules = [{ key: 'orden:git push', label: 'x', createdAt: 0 }];
    expect(autoDecision(at('confiado', { rules }), bash('git push'))).toBeNull();
    expect(autoDecision(at('confiado'), bash('sudo npm install zod'))).toBeNull();
  });
});

describe('reglas propuestas', () => {
  it('a la segunda aprobación propone la regla, y al aceptarla se aprueba sola', () => {
    let policy = noteApproval(at('smart'), bash('npm install zod'));
    expect(policy.proposals).toEqual([]);
    policy = noteApproval(policy, bash('npm install valibot'));
    expect(policy.proposals).toEqual([
      { key: 'instalar:npm', label: 'Instalar paquetes nuevos con npm', count: 2 },
    ]);
    expect(autoDecision(policy, bash('npm install dayjs'))).toBeNull();

    policy = acceptProposal(policy, 'instalar:npm', 5);
    expect(policy.proposals).toEqual([]);
    expect(policy.rules).toEqual([
      { key: 'instalar:npm', label: 'Instalar paquetes nuevos con npm', createdAt: 5 },
    ]);
    expect(autoDecision(policy, bash('npm install dayjs'))).toBe(
      'tu regla «Instalar paquetes nuevos con npm»',
    );
    // Otra herramienta u otra cosa siguen preguntando.
    expect(autoDecision(policy, bash('pnpm add dayjs'))).toBeNull();
    expect(autoDecision(policy, bash('npm install dayjs && rm -rf src'))).toBeNull();
  });

  it('una regla de leer cubre las carpetas de dentro, no las de al lado', () => {
    const read = (path: string): PermissionRequest => ({
      tool: 'Read',
      command: path,
      reason: '',
      what: '',
    });
    let policy = twice(at('smart'), read('/Users/osel/p/otro/a.ts'));
    policy = acceptProposal(policy, 'leer:/Users/osel/p/otro', 1);
    expect(autoDecision(policy, read('/Users/osel/p/otro/src/b.ts'))).not.toBeNull();
    expect(autoDecision(policy, read('/Users/osel/p/otro2/b.ts'))).toBeNull();
  });

  it('si dices que siga preguntando, no se vuelve a proponer', () => {
    let policy = twice(at('smart'), bash('npm install zod'));
    policy = dismissProposal(policy, 'instalar:npm');
    expect(policy.proposals).toEqual([]);
    policy = twice(policy, bash('npm install zod'));
    expect(policy.proposals).toEqual([]);
  });

  it('no propone lo que el nivel ya aprueba solo ni lo que no puede tener regla', () => {
    expect(twice(at('smart'), bash('npm ci')).proposals).toEqual([]);
    expect(twice(at('smart'), bash('npm ci && npm test')).proposals).toEqual([]);
    expect(
      twice(at('smart'), { tool: 'Presupuesto', command: 'x', reason: '', what: '' }).proposals,
    ).toEqual([]);
  });

  it('quitar una regla vuelve a preguntar', () => {
    let policy = acceptProposal(twice(at('smart'), bash('npm install zod')), 'instalar:npm', 1);
    policy = removeRule(policy, 'instalar:npm');
    expect(policy.rules).toEqual([]);
    expect(autoDecision(policy, bash('npm install zod'))).toBeNull();
  });
});
