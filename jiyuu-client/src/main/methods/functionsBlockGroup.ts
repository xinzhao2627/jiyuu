import { isBefore, isSameDay, isSameHour, isSameWeek } from "date-fns";
import { db } from "../database/initializations";
import { block_group, block_group_config } from "../database/tableInterfaces";
import {
	Password_Config,
	RandomText_Config,
	RestrictTimer_Config,
	UsageLimitData_Config,
} from "../../lib/jiyuuInterfaces";
// import { RawBuilder, sql } from "kysely";

export async function getBlockGroup(): Promise<block_group[] | undefined> {
	const rows = await db?.selectFrom("block_group").selectAll().execute();
	return rows;
}

export async function setBlockGroup(
	group: block_group,
	new_group_name: string | undefined = undefined,
): Promise<void> {
	if (!group) throw "Invalid data provided for renaming block group";

	// if rename config exists and wants to rename, then rename
	const name =
		new_group_name && group.group_name !== new_group_name
			? new_group_name
			: group.group_name;
	await db
		?.updateTable("block_group")
		.set({
			group_name: name,
			is_activated: group.is_activated,
			is_grayscaled: group.is_grayscaled,
			is_covered: group.is_covered,
			is_muted: group.is_muted,
			restriction_type: group.restriction_type,
			auto_deactivate: group.auto_deactivate,
			is_blurred: group.is_blurred,
		})
		.where("id", "=", group.id)
		.executeTakeFirst();
}

export async function blockGroupDelete(id: number): Promise<void> {
	await db
		?.deleteFrom("blocked_content")
		.where("block_group_id", "=", id)
		.executeTakeFirst();

	await db
		?.deleteFrom("block_group_config")
		.where("block_group_id", "=", id)
		.executeTakeFirst();

	await db
		?.deleteFrom("block_group_usage_log")
		.where("block_group_id", "=", id)
		.executeTakeFirst();

	await db?.deleteFrom("block_group").where("id", "=", id).executeTakeFirst();
}

// this function is being called every second by the interval in index.ts
export async function updateBlockGroup(): Promise<void> {
	let cr = await db
		?.selectFrom("block_group_config")
		.select("config_type")
		.where((eb) =>
			eb.or([
				eb("config_type", "=", "usageLimit"),
				eb("config_type", "=", "restrictTimer"),
			]),
		)
		.selectAll()
		.execute();
	if (!cr) return;

	async function groupAutoDeact(
		id: number,
		pause_until: number,
	): Promise<void> {
		if (pause_until > 0) return;
		await db
			?.updateTable("block_group")
			.set({ is_activated: 0 })
			.where("id", "=", id)
			.where("auto_deactivate", "=", 1)
			.executeTakeFirst();
	}
	// this function updates the usage_time_left
	const currentDate = new Date();
	const elRemove: block_group_config[] = [];
	for (const r of cr) {
		const cd = JSON.parse(r.config_data) as
			| UsageLimitData_Config
			| RestrictTimer_Config
			| Password_Config
			| RandomText_Config;
		if (cd.config_type === "usageLimit") {
			const candiDate = new Date(cd.last_updated_date);

			// if there is a pause and that pause's time is up, set it to 0
			// 0 means theres no current pause
			const x =
				currentDate.getTime() - (cd.pause_until || currentDate.getTime()); // do this so theres no negative
			const new_pause_until = Math.max(x, 0);
			const setUsageTimeLeft = (cd: UsageLimitData_Config):void => {
				let usage_time_left = cd.usage_reset_value;
				if (cd.usage_reset_value_mode === "minute") usage_time_left*=60;
				else if (cd.usage_reset_value_mode === "hour") usage_time_left*=60*60;
				cd.usage_time_left = usage_time_left
			}
			switch (cd.usage_reset_type) {
				// if there is a block that has a day reset,
				// check if the day is new then if it is, reset the timeleft.. do also for hour and week
				case "d": {
					// we also check month and year if a user didnt logged in for 1 month or 1 year
					if (!isSameDay(candiDate, currentDate)) {
						cd.last_updated_date = currentDate.toISOString();
						setUsageTimeLeft(cd)
						await groupAutoDeact(r.block_group_id, new_pause_until);
					}
					break;
				}
				case "h": {
					if (!isSameHour(candiDate, currentDate)) {
						cd.last_updated_date = currentDate.toISOString();
						setUsageTimeLeft(cd)
						await groupAutoDeact(r.block_group_id, new_pause_until);
					}
					break;
				}
				case "w": {
					if (!isSameWeek(candiDate, currentDate)) {
						cd.last_updated_date = currentDate.toISOString();
						setUsageTimeLeft(cd)
						await groupAutoDeact(r.block_group_id, new_pause_until);
					}
					break;
				}
				default: {
					console.log("error updating the reset value");
					break;
				}
			}
			if (new_pause_until > 0) {
				// cd.pause_until = new_pause_until;
				cd.pause_until = 0;
			}
		}
		// else if ... do also for restricted timer
		else if (cd.config_type === "restrictTimer") {
			const oldDate = cd.end_date;
			// if the date has already passed or is due, remove it from the config and also set the restrictio nto null from the block group
			if (isBefore(oldDate, currentDate)) {
				elRemove.push(r);
				await db
					?.deleteFrom("block_group_config")
					.where("config_type", "=", cd.config_type)
					.where("block_group_id", "=", r.block_group_id)
					.executeTakeFirst();
				await db
					?.updateTable("block_group")
					.set({ restriction_type: null })
					.where("id", "=", r.block_group_id)
					.executeTakeFirst();
			}
		}
		r.config_data = JSON.stringify(cd);
	}

	// if there are configs that were already removed,
	// exclude them from the ones that needs to be updated
	if (elRemove.length > 0) {
		cr = cr.filter((r) => {
			// check if r is in elRemove
			const isInElRemove = elRemove.find(
				(e) =>
					e.block_group_id === r.block_group_id &&
					e.config_type === r.config_type,
			);
			// if its in elRemove, make it false to be excluded in the new cr, else keep it by setting it to true
			return isInElRemove ? false : true;
		});
	}

	// then update it back to config data
	for (const r of cr) {
		await db
			?.updateTable("block_group_config")
			.set({ config_data: r.config_data })
			.where("block_group_id", "=", r.block_group_id)
			.where("config_type", "=", r.config_type)
			.executeTakeFirst();
	}
}

export function resolveUsageLimitConfig(
	incoming: UsageLimitData_Config,
	existing: UsageLimitData_Config | null,
	isLocked: boolean,
): UsageLimitData_Config {
	const val = Number(incoming.usage_reset_value);
	const mode = incoming.usage_reset_value_mode;
	const period = incoming.usage_reset_type;

	if (
		!Number.isInteger(val) ||
		val < 1 ||
		!["minute", "hour"].includes(mode) ||
		!["h", "d", "w"].includes(period)
	) {
		throw "Invalid usage limit configuration";
	}

	const newSeconds = mode === "hour" ? val * 3600 : val * 60;
	if (
		(period === "h" && newSeconds > 3600) ||
		(period === "d" && newSeconds > 86400) ||
		(period === "w" && newSeconds > 604800)
	) {
		throw "Usage limit cannot exceed the chosen reset interval";
	}

	let pause_until = 0;
	let timeLeft = newSeconds;
	let lastUpdatedDate = new Date().toISOString();

	if (existing) {
		pause_until = Math.max(existing.pause_until || 0, pause_until);

		if (isLocked) {
			const oldLimitSeconds =
				existing.usage_reset_value_mode === "hour"
					? existing.usage_reset_value * 3600
					: existing.usage_reset_value * 60;
			const periodRank: Record<"h" | "d" | "w", number> = {
				h: 1,
				d: 2,
				w: 3,
			};

			if (newSeconds > oldLimitSeconds) {
				throw "Cannot increase usage limit while group is locked";
			}
			if (periodRank[period] < periodRank[existing.usage_reset_type]) {
				throw "Cannot shorten reset cycle while group is locked";
			}

			const existingTimeLeft = Number.isFinite(existing.usage_time_left)
				? existing.usage_time_left
				: 0;
			const consumed = Math.max(0, oldLimitSeconds - existingTimeLeft);
			timeLeft = Math.max(0, newSeconds - consumed);
			lastUpdatedDate = existing.last_updated_date || lastUpdatedDate;
		}
	}

	return {
		config_type: "usageLimit",
		usage_reset_value: val,
		usage_reset_value_mode: mode,
		usage_reset_type: period,
		usage_time_left: timeLeft,
		last_updated_date: lastUpdatedDate,
		pause_until: pause_until,
	};
}
