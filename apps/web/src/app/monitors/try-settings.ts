import { testMonitor } from "@vigia/engine";
import {
  type MonitorFormState,
  readChannelIds,
  readFormValues,
  readMonitorForm,
} from "./new/form-data";

/** Runs one check with what is typed in the form, saving nothing, and hands the form back with the result. */
export async function trySettings(formData: FormData): Promise<MonitorFormState> {
  const state: MonitorFormState = {
    values: readFormValues(formData),
    channelIds: readChannelIds(formData),
    invalid: [],
    notSaved: false,
  };
  const result = await testMonitor(readMonitorForm(formData));
  return result.ok ? { ...state, test: result.check } : { ...state, invalid: result.invalid };
}
