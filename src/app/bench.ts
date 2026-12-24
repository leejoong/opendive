/**
 * npm run bench -- --service=gemini --model=gemini-3.5-flash-lite
 *
 * Gives a model the tasks of the practice desk, on a desk nobody sees. Nothing
 * real is touched. The key is taken from the usual environment variable.
 * Without a service, the scripted demo does the few tasks it knows.
 */

import { makeBrain, SERVICES, tryOut } from '../brains/index.ts';
import { demoRequests, makeScriptedBrain } from '../brains/scripted.ts';
import { runBench } from '../bench/run.ts';
import { TASKS } from '../bench/tasks.ts';
import { languageFor } from '../core/i18n.ts';
import type { Brain } from '../core/types.ts';

/** Without a graphics card, a model may need a minute for each of the few questions. */
const TRYING_MS = 15 * 60_000;

/** The value of --name=value. */
const flag = (name: string): string | undefined => process.argv.find((arg) => arg.startsWith(`--${name}=`))?.slice(name.length + 3);

export async function bench(): Promise<void> {
  const language = languageFor(flag('language'));
  const id = flag('service');
  const known: string[] = Object.values(demoRequests(language));
  const only = flag('only')?.split(',') ?? (id ? undefined : TASKS.filter(({ request }) => known.includes(request[language])).map((task) => task.id));
  const brain = id ? await brainFor(id) : makeScriptedBrain(language);
  const { file, runs } = await runBench({ brain, language, ...(only && { only }), times: Number(flag('times') ?? 1) });
  console.log(`\nWritten to ${file}`);
  // A model may fail, and that is a result. When the script fails, OpenDive is broken.
  if (!id && runs.some(({ wrong }) => wrong !== null)) throw new Error('The scripted demo did not do what it should.');
}

async function brainFor(id: string): Promise<Brain> {
  const service = SERVICES.find((one) => one.id === id);
  if (!service) throw new Error(`There is no service called "${id}". Known are ${SERVICES.map((one) => one.id).join(', ')}.`);
  const address = flag('address');
  const setup = {
    service: id, model: flag('model') ?? service.models[0]?.id ?? '', ...(address !== undefined && { baseUrl: address }),
    key: service.variables.map((name) => process.env[name]).find(Boolean) ?? '',
  };
  if (setup.key === '' && service.variables.length > 0) console.log(`There is no key in ${service.variables.join(' or ')}. The one from the settings is not used here.`);
  console.log(`Trying ${setup.model} out first…`);
  const { sees, measure, hasty, quirks } = await tryOut(setup, AbortSignal.timeout(TRYING_MS));
  return makeBrain({ ...setup, sees, measure, hasty, quirks });
}
