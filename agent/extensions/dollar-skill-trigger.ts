import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type SlashCommandInfo,
} from "@mariozechner/pi-coding-agent";
import { matchesKey, type AutocompleteItem, type AutocompleteProvider } from "@mariozechner/pi-tui";

type SkillCommand = {
	commandName: string;
	skillName: string;
	description?: string;
};

type DollarContext = {
	line: string;
	nameStart: number;
	tokenEnd: number;
	prefix: string;
};

function normalizeSkillToken(value: string): string {
	return value.trim().replace(/^\/?skill:/i, "");
}

function toSkillCommand(command: SlashCommandInfo): SkillCommand {
	return {
		commandName: command.name,
		skillName: normalizeSkillToken(command.name),
		description: command.description,
	};
}

function getSkills(pi: ExtensionAPI): SkillCommand[] {
	return pi
		.getCommands()
		.filter((command): command is SlashCommandInfo & { source: "skill" } => command.source === "skill")
		.map(toSkillCommand)
		.sort((a, b) => a.skillName.localeCompare(b.skillName));
}

function getDollarContext(lines: string[], cursorLine: number, cursorCol: number): DollarContext | null {
	if (cursorLine !== 0) return null;

	const line = lines[0] ?? "";
	const leadingWhitespace = line.match(/^\s*/)?.[0].length ?? 0;
	if (line.slice(leadingWhitespace, leadingWhitespace + 1) !== "$") return null;
	if (cursorCol < leadingWhitespace + 1) return null;

	const nameStart = leadingWhitespace + 1;
	const beforeCursor = line.slice(nameStart, cursorCol);
	if (/\s/.test(beforeCursor)) return null;

	let tokenEnd = nameStart;
	while (tokenEnd < line.length && !/\s/.test(line[tokenEnd] ?? "")) {
		tokenEnd++;
	}

	return {
		line,
		nameStart,
		tokenEnd,
		prefix: beforeCursor,
	};
}

function parseDollarInput(text: string): { requestedSkill: string; args: string } | null {
	const trimmedStart = text.trimStart();
	if (!trimmedStart.startsWith("$")) return null;

	const afterDollar = trimmedStart.slice(1).trimStart();
	if (!afterDollar) return { requestedSkill: "", args: "" };

	const firstWhitespace = afterDollar.search(/\s/);
	if (firstWhitespace === -1) {
		return { requestedSkill: afterDollar, args: "" };
	}

	const requestedSkill = afterDollar.slice(0, firstWhitespace).trim();
	const args = afterDollar.slice(firstWhitespace).trimStart();
	return { requestedSkill, args };
}

async function pickSkill(
	skills: SkillCommand[],
	title: string,
	ctx: ExtensionContext,
): Promise<SkillCommand | undefined> {
	if (!ctx.hasUI || skills.length === 0) return undefined;

	const options = skills.map((skill) =>
		skill.description ? `${skill.skillName} — ${skill.description}` : skill.skillName,
	);
	const byOption = new Map(options.map((option, index) => [option, skills[index]!]));
	const selected = await ctx.ui.select(title, options);
	if (!selected) return undefined;
	return byOption.get(selected);
}

class DollarSkillAutocompleteProvider implements AutocompleteProvider {
	constructor(
		private readonly base: AutocompleteProvider,
		private readonly listSkills: () => SkillCommand[],
	) {}

	getSuggestions(lines: string[], cursorLine: number, cursorCol: number) {
		const context = getDollarContext(lines, cursorLine, cursorCol);
		if (!context) return this.base.getSuggestions(lines, cursorLine, cursorCol);

		const prefixLower = normalizeSkillToken(context.prefix).toLowerCase();
		const skills = this.listSkills();
		const filtered = prefixLower
			? skills.filter((skill) => skill.skillName.toLowerCase().includes(prefixLower))
			: skills;
		if (filtered.length === 0) return null;

		const items: AutocompleteItem[] = filtered.map((skill) => ({
			value: skill.skillName,
			label: skill.skillName,
			description: skill.description,
		}));
		return { items, prefix: context.prefix };
	}

	applyCompletion(lines: string[], cursorLine: number, cursorCol: number, item: AutocompleteItem, _prefix: string) {
		const context = getDollarContext(lines, cursorLine, cursorCol);
		if (!context) return this.base.applyCompletion(lines, cursorLine, cursorCol, item, _prefix);

		const before = context.line.slice(0, context.nameStart);
		const after = context.line.slice(context.tokenEnd);
		const spacer = after.length === 0 ? " " : /^\s/.test(after) ? "" : " ";
		const nextLine = `${before}${item.value}${spacer}${after}`;

		const nextLines = [...lines];
		nextLines[0] = nextLine;
		return {
			lines: nextLines,
			cursorLine: 0,
			cursorCol: before.length + item.value.length + spacer.length,
		};
	}

	shouldTriggerFileCompletion(lines: string[], cursorLine: number, cursorCol: number): boolean {
		const provider = this.base as AutocompleteProvider & {
			shouldTriggerFileCompletion?: (lines: string[], cursorLine: number, cursorCol: number) => boolean;
		};
		return provider.shouldTriggerFileCompletion?.(lines, cursorLine, cursorCol) ?? true;
	}

	getForceFileSuggestions(lines: string[], cursorLine: number, cursorCol: number) {
		const provider = this.base as AutocompleteProvider & {
			getForceFileSuggestions?: (
				lines: string[],
				cursorLine: number,
				cursorCol: number,
			) => { items: AutocompleteItem[]; prefix: string } | null;
		};
		return provider.getForceFileSuggestions?.(lines, cursorLine, cursorCol) ?? null;
	}
}

class DollarSkillEditor extends CustomEditor {
	private listSkills: () => SkillCommand[] = () => [];

	setSkillLookup(listSkills: () => SkillCommand[]): void {
		this.listSkills = listSkills;
	}

	override setAutocompleteProvider(provider: AutocompleteProvider): void {
		super.setAutocompleteProvider(new DollarSkillAutocompleteProvider(provider, () => this.listSkills()));
	}

	override handleInput(data: string): void {
		super.handleInput(data);

		const isPrintableChar = data.length === 1 && data.charCodeAt(0) >= 32;
		const shouldTrigger =
			data === "$" ||
			isPrintableChar ||
			matchesKey(data, "backspace") ||
			matchesKey(data, "delete");
		if (!shouldTrigger) return;

		const cursor = this.getCursor();
		const context = getDollarContext(this.getLines(), cursor.line, cursor.col);
		if (!context) return;

		const editor = this as unknown as { tryTriggerAutocomplete?: (explicitTab?: boolean) => void };
		editor.tryTriggerAutocomplete?.();
	}
}

function installEditor(pi: ExtensionAPI, ctx: ExtensionContext): void {
	if (!ctx.hasUI) return;
	ctx.ui.setEditorComponent((tui, theme, keybindings) => {
		const editor = new DollarSkillEditor(tui, theme, keybindings);
		editor.setSkillLookup(() => getSkills(pi));
		return editor;
	});
}

export default function dollarSkillTrigger(pi: ExtensionAPI) {
	pi.on("session_start", async (_event, ctx) => {
		installEditor(pi, ctx);
	});

	pi.on("session_switch", async (_event, ctx) => {
		installEditor(pi, ctx);
	});

	pi.on("input", async (event, ctx) => {
		if (event.source === "extension") return { action: "continue" };

		const parsed = parseDollarInput(event.text);
		if (!parsed) return { action: "continue" };

		const allSkills = getSkills(pi);
		if (allSkills.length === 0) {
			ctx.ui.notify("No skills are available to run.", "warning");
			return { action: "handled" };
		}

		const requestedSkill = normalizeSkillToken(parsed.requestedSkill);
		const requestedLower = requestedSkill.toLowerCase();
		const exact = requestedSkill
			? allSkills.find((skill) => skill.skillName.toLowerCase() === requestedLower)
			: undefined;

		let selectedSkill = exact;
		if (!selectedSkill) {
			const filtered = requestedSkill
				? allSkills.filter((skill) => skill.skillName.toLowerCase().includes(requestedLower))
				: allSkills;

			if (filtered.length === 1) {
				selectedSkill = filtered[0]!;
			} else {
				const title = requestedSkill ? `Choose skill for $${requestedSkill}` : "Choose a skill";
				selectedSkill = await pickSkill(filtered, title, ctx);
			}
		}

		if (!selectedSkill) {
			if (requestedSkill) {
				ctx.ui.notify(`No skill matches "${requestedSkill}"`, "warning");
			}
			return { action: "handled" };
		}

		const command = `/${selectedSkill.commandName}`;
		const text = parsed.args ? `${command} ${parsed.args}` : command;
		return { action: "transform", text, images: event.images };
	});
}
