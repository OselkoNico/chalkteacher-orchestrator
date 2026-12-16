import { t } from '../i18n';
import { COMPACT_AFTER, turnContext } from './compaction';
import { currentWindow, formatReset, type LimitWindow, type LimitsSnapshot } from './limits';
import { formatTokens, type RealProvider } from './live';
import type { Skill } from './skills';
import { SLASH_COMMANDS, type SlashCommand } from './slashCommands';
import type { TeacherConfig, TeacherMemory } from './teacherBrain';
import type { Usage } from './types';

/**
 * Lo que contesta la app a cada comando con barra. Todo sale de lo que ya
 * sabe la app: ninguno pregunta al modelo.
 */

const s = () => t.slash;

export const CLI_LABEL: Record<RealProvider, string> = { claude: 'Claude Code', codex: 'Codex' };

/** Lo que va detrás del nombre en la lista y en /help: «[modelo]». */
export function slashArgsHint(command: SlashCommand, provider: RealProvider): string {
  if (command.action === 'compact') return s().args.compact;
  if (command.action === 'effort') return s().args.effort;
  if (command.action === 'model')
    return provider === 'codex' ? s().args.modelCodex : s().args.model;
  return '';
}

/** Los comandos de esta IA como los pinta la lista al escribir «/». */
export function slashEntries(commands: readonly SlashCommand[], provider: RealProvider) {
  return commands.map((command) => ({
    name: command.name,
    args: slashArgsHint(command, provider),
    description: s().descriptions[command.action],
    takesArgs: command.takesArgs,
  }));
}

export function slashHelp(provider: RealProvider): string {
  const lines = SLASH_COMMANDS[provider]
    .filter((c) => !c.alias)
    .map((c) => {
      const args = slashArgsHint(c, provider);
      return `- \`/${c.name}${args ? ` ${args}` : ''}\`: ${s().descriptions[c.action]}`;
    });
  return [s().helpTitle(CLI_LABEL[provider]), '', ...lines].join('\n');
}

export function slashStatus(
  config: TeacherConfig,
  inSession: boolean,
  lastUsage: Usage | null,
  personality: string,
): string {
  const rows = s().statusRows;
  const used = turnContext(lastUsage);
  const context = lastUsage
    ? rows.contextValue(formatTokens(used), formatTokens(COMPACT_AFTER))
    : rows.noContext;
  return [
    `- ${rows.cli}: ${CLI_LABEL[config.provider]}`,
    `- ${rows.model}: ${config.model}`,
    `- ${rows.effort}: ${s().effortNames[config.effort]}`,
    `- ${rows.personality}: ${personality}`,
    `- ${rows.session}: ${inSession ? rows.sessionOpen : rows.sessionNew}`,
    `- ${rows.context}: ${context}`,
  ].join('\n');
}

function windowText(window: LimitWindow | null, now: number): string {
  const live = currentWindow(window, now);
  if (!live) return s().usageUnknown;
  return s().usageWindow(Math.round(live.usedPercent), formatReset(live.resetsAt, now));
}

export function slashUsage(provider: RealProvider, snapshot: LimitsSnapshot, now: number): string {
  const limits = snapshot[provider];
  if (!limits) return s().usageNone(CLI_LABEL[provider]);
  return s().usage(
    CLI_LABEL[provider],
    windowText(limits.fiveHour, now),
    windowText(limits.weekly, now),
  );
}

export function slashMemory(memory: TeacherMemory): string {
  if (!memory.general.trim() && !memory.proyecto.trim()) return s().memoryEmpty;
  return s().memory(
    memory.general.trim() || s().memoryNone,
    memory.proyecto.trim() || s().memoryNone,
  );
}

export function slashSkills(skills: readonly Skill[]): string {
  if (skills.length === 0) return s().skillsNone;
  return [
    s().skillsTitle,
    '',
    ...skills.map(
      (skill) =>
        `- **${skill.name}**: ${skill.description}${skill.committed ? '' : s().skillUncommitted}`,
    ),
  ].join('\n');
}

export function slashModelList(
  config: TeacherConfig,
  options: readonly { value: string; label: string }[],
): string {
  if (options.length === 0) return s().noModels;
  const list = options
    .map((o) => `- \`${o.value}\`${o.label && o.label !== o.value ? ` (${o.label})` : ''}`)
    .join('\n');
  const example =
    config.provider === 'codex'
      ? `/model ${options[0]?.value ?? ''} ${s().effortNames.alta}`
      : `/model ${options[0]?.value ?? ''}`;
  return s().modelList(config.model, list, example);
}
