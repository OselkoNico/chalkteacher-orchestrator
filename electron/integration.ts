import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import { z } from 'zod';
import { BranchSchema } from '../src/core/live';
import { prBody, prPreview } from '../src/core/pullRequest';
import type { Task } from '../src/core/types';
import { stringsFor, type Language } from '../src/i18n';
const run = promisify(execFile);
export const Operation = z.enum(['inspect', 'merge', 'push', 'pr', 'ci', 'clean']);
export type IntegrationOperation = z.infer<typeof Operation>;
export async function integrate(
  repo: string,
  task: Task,
  operation: IntegrationOperation,
  confirm: (details: string) => Promise<boolean>,
  valid: () => boolean,
  transport?: (bin: string, ...args: string[]) => Promise<string>,
  language: Language = 'es',
) {
  const { approval, branch } = task;
  if (
    task.status !== 'terminada' ||
    !approval?.commit ||
    !approval.base ||
    !branch ||
    !BranchSchema.safeParse(branch).success ||
    branch.split('-')[0] !== 'tarea/' + task.id.toLowerCase()
  )
    throw new Error('Entrega no disponible');
  const { commit, base } = approval;
  if (!/^[a-f0-9]{40}$/.test(commit) || !/^\w[\w./-]*$/.test(base) || base === branch)
    throw new Error('Base o commit no válido');
  const execute = async (bin: string, ...args: string[]) =>
    (
      await run(bin, args, {
        cwd: repo,
        timeout: 60000,
        env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GH_PROMPT_DISABLED: '1' },
      })
    ).stdout.trim();
  const remoteCommand = transport ?? execute;
  const git = (...args: string[]) => execute('git', '-c', 'core.hooksPath=/dev/null', ...args);
  const inspect = async () => {
    const head = await git('rev-parse', '--verify', 'refs/heads/' + base);
    const source = await git('rev-parse', '--verify', 'refs/heads/' + branch).catch(() => '');
    const current = await git('symbolic-ref', '--short', 'HEAD');
    const remote = await git('remote', 'get-url', '--push', '--all', 'origin').catch(() => '');
    const merged = await git('merge-base', '--is-ancestor', commit, head).then(
      () => true,
      (e: unknown) => {
        if ((e as { code: number }).code === 1) return false;
        throw e;
      },
    );
    const dirty = !!(await git('status', '--porcelain'));
    return { head, source, current, remote, merged, dirty };
  };
  const first = await inspect();
  const { head, source, current, remote, merged, dirty } = first;
  // Un squash o un rebase pueden contener ya el cambio sin el commit original.
  const simulation = merged
    ? null
    : await git('merge-tree', '--write-tree', head, commit).catch((e: unknown) =>
        (e as { code: number }).code === 1 ? 'conflict' : null,
      );
  const uncertain =
    !merged && (!simulation || simulation === (await git('rev-parse', head + '^{tree}')));
  const status = merged
    ? 'integrated'
    : !source
      ? 'missing'
      : source !== commit || uncertain
        ? 'unknown'
        : 'pending';
  if (operation === 'inspect') {
    const diff = await git('diff', '--stat', head + '...' + commit);
    const conflict = simulation === 'conflict' ? true : uncertain ? null : false;
    return {
      status,
      text:
        (conflict === true ? '⚠ conflict' : conflict === null ? '?' : '✓') +
        '\n' +
        diff.slice(0, 8000),
    };
  }
  if (current !== base || dirty || source !== commit || merged !== (operation === 'clean'))
    throw new Error('Revisa la rama, el estado de integración y los cambios locales.');
  const external = ['push', 'pr', 'ci'].includes(operation);
  const github = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(
    remote,
  )?.[1];
  if (external && !github)
    throw new Error('Se requiere un único destino origin de GitHub sin credenciales en la URL.');
  if (uncertain || simulation === 'conflict')
    throw new Error('Integración incierta o conflicto. Revisa la diferencia manualmente.');
  // Tus ganchos de Git se respetan, salvo que la entrega del alumno los toque:
  // entonces se ejecutaría código suyo al fusionar o publicar, y se saltan.
  const hooks = await hooksTouched((...args) => execute('git', ...args), head, commit);
  const own = (...args: string[]) => (hooks.touched ? git(...args) : execute('git', ...args));
  const words = stringsFor(language).pullRequest;
  const body =
    operation === 'pr'
      ? prBody(task, words, [
          [repo + '/', ''],
          [repo, '.'],
          [homedir(), '~'],
        ])
      : '';
  const details = [
    DESCRIPTION[operation](task.id, task.title, branch, base),
    '',
    'Proyecto: ' + repo,
    external ? 'Remoto: ' + remote : 'Solo en este Mac, sin tocar GitHub.',
    'Entrega: ' + branch + ' @ ' + commit.slice(0, 12),
    'Destino: ' + base + ' @ ' + head.slice(0, 12),
    ...(operation === 'merge' || operation === 'push'
      ? [
          hooks.touched
            ? '⚠ La entrega cambia tus ganchos de Git (' +
              hooks.dir +
              '): esta vez no se ejecutarán.'
            : hooks.dir
              ? 'Se ejecutarán tus ganchos de Git como siempre.'
              : '',
        ]
      : []),
    // Va a GitHub: se enseña antes, como todo lo demás.
    ...(body ? ['', words.preview + ':', '', prPreview(body, words)] : []),
  ]
    .filter((line, i, all) => line !== '' || all[i - 1] !== '')
    .join('\n');
  if (operation !== 'ci' && !(await confirm(details))) return { status, text: '—' };
  if (JSON.stringify(first) !== JSON.stringify(await inspect()) || !valid())
    throw new Error('El proyecto ha cambiado');
  if (operation === 'merge' && !(await git('config', 'user.email').catch(() => '')))
    throw new Error('Configura tu nombre y correo de Git (git config user.name y user.email).');
  if (operation === 'merge')
    await own('merge', '--no-ff', '-m', `Merge ${task.id}: ${task.title} (${branch})`, commit);
  if (operation === 'clean') await git('branch', '-d', '--', branch);
  if (operation === 'push')
    await remoteCommand(
      'git',
      ...(hooks.touched ? ['-c', 'core.hooksPath=/dev/null'] : []),
      '-c',
      'push.followTags=false',
      'push',
      '--recurse-submodules=no',
      'origin',
      commit + ':refs/heads/' + branch,
    );
  if (github && (operation === 'pr' || operation === 'ci')) {
    const gh = async (...args: string[]) =>
      remoteCommand('gh', ...args, '--repo', github).catch((err: unknown) => {
        if (args[1] === 'checks' && (err as { code?: number }).code === 8) return 'CI pendiente';
        if (
          args[1] === 'checks' &&
          (err as { code?: number; stdout?: string }).code === 1 &&
          (err as { stdout?: string }).stdout?.trim()
        )
          return 'CI fallida';
        if (/auth|not logged|401/i.test(String(err)))
          throw new Error('gh: inicia sesión en GitHub.');
        throw new Error(
          args[1] === 'checks'
            ? 'gh: CI no disponible.'
            : 'gh: comprueba el acceso al repositorio.',
        );
      });
    const tip = await remoteCommand(
      'git',
      'ls-remote',
      '--heads',
      remote,
      'refs/heads/' + branch,
    ).catch(() => {
      throw new Error('No se pudo consultar la rama remota.');
    });
    if (tip.split(/\s/)[0] !== commit) throw new Error('Publica primero el commit aprobado.');
    const existing = await gh(
      'pr',
      'list',
      '--base',
      base,
      '--head',
      branch,
      '--json',
      'url',
      '--jq',
      '.[0].url // empty',
    );
    if (operation === 'ci') return { status, text: await gh('pr', 'checks', branch) };
    if (!valid() || JSON.stringify(first) !== JSON.stringify(await inspect()))
      throw new Error('El proyecto ha cambiado');
    return {
      status,
      text:
        existing ||
        (await gh(
          'pr',
          'create',
          '--draft',
          '--base',
          base,
          '--head',
          branch,
          '--title',
          task.title,
          '--body',
          body,
        )),
    };
  }
  return { status: operation === 'merge' ? 'integrated' : status, text: '✓ ' + operation };
}

/** Qué va a pasar, en palabras, para el diálogo de confirmación. */
const DESCRIPTION: Record<
  IntegrationOperation,
  (id: string, title: string, branch: string, base: string) => string
> = {
  inspect: (id, title) => `Comprobar ${id} «${title}».`,
  merge: (id, title, branch, base) =>
    `Fusionar ${id} «${title}» en ${base}.\nSe crea un commit de fusión en tu rama ${base} con lo de ${branch}. No se publica nada.`,
  push: (id, title, branch) =>
    `Publicar la rama ${branch} de ${id} «${title}» en GitHub.\nSolo esa rama, sin forzar y sin etiquetas.`,
  pr: (id, title, branch, base) =>
    `Abrir una PR en borrador de ${branch} hacia ${base} para ${id} «${title}».\nSi ya existe, se reutiliza.`,
  ci: (id, title) => `Consultar la CI de la PR de ${id} «${title}».`,
  clean: (id, title, branch) =>
    `Borrar la rama local ${branch} de ${id} «${title}».\nYa está integrada; la de GitHub no se toca.`,
};

/**
 * Dónde están los ganchos de Git del proyecto y si la entrega los cambia. Si
 * viven en una carpeta del repositorio (como .husky) y el alumno la tocó, no
 * deben ejecutarse con lo suyo.
 */
async function hooksTouched(
  /** Git tal cual, con la configuración del proyecto. */
  git: (...args: string[]) => Promise<string>,
  head: string,
  commit: string,
): Promise<{ dir: string; touched: boolean }> {
  const configured = await git('config', '--get', 'core.hooksPath').catch(() => '');
  if (!configured) return { dir: '', touched: false };
  const dir = configured.replace(/^\.\//, '').replace(/\/+$/, '');
  if (dir.startsWith('/') || dir.startsWith('~') || dir.startsWith('..'))
    return { dir, touched: false };
  // Husky apunta a .husky/_, pero los ganchos de verdad están en .husky.
  const top = dir.split('/')[0] ?? dir;
  const changed = await git('diff', '--name-only', head + '...' + commit, '--', top);
  return { dir, touched: changed !== '' };
}
