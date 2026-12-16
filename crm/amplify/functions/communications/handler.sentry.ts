import { monitorHandler } from "../monitoring";
import { handler as originalHandler } from "./handler";
import { configureCommunicationTables } from "./modelTables";
configureCommunicationTables(process.env);
export const handler = monitorHandler(originalHandler, "communications.handler");
