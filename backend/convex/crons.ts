import { cronJobs } from "convex/server";
import { internal } from "./_generated/api";

const crons = cronJobs();

crons.hourly("clean up old drops", { minuteUTC: 23 }, internal.drops.cleanup);

export default crons;
