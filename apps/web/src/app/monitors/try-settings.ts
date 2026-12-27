import { testMonitor } from "@vigia/engine";
import { getDb } from "@/lib/db";
import {
  type MonitorFormState,
  readChannelIds,
  readFormValues,
  readMonitorForm,
} from "./new/form-data";

/**
 * Runs one check with what is typed in the form, saving nothing, and hands the
 * form back with the result. Given the monitor being changed, a connection
 * string left blank is the one that monitor has saved.
 */
export async function trySettings(
  formData: FormData,
  monitorId?: string,
): Promise<MonitorFormState> {
  const state: MonitorFormState = {
    values: readFormValues(formData),
    channelIds: readChannelIds(formData),
    invalid: [],
    notSaved: false,
  };
  const db = getDb();
  const saved = db && monitorId ? { db, monitorId } : undefined;
  const result = await testMonitor(readMonitorForm(formData), { saved });
  return result.ok ? { ...state, test: result.check } : { ...state, invalid: result.invalid };
}
