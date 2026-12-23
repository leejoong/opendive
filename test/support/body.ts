/** Stands in for the process with the hands and for the list of installed apps, which body.ts would start and ask Windows for. */

/** What the hands were asked, and what they answer. */
export const hands = { asked: [] as Array<{ call: string; args: unknown[] }>, answer: (_call: string): unknown => null };

export class HandsClient {
  async call(call: string, ...args: unknown[]): Promise<unknown> {
    hands.asked.push({ call, args });
    return hands.answer(call);
  }
  end(): void {}
}

export const installedApps = async (): Promise<unknown[]> => [{ name: 'Notes', id: 'notes' }];
export const startApp = ({ id }: { id: string }): void => { hands.asked.push({ call: 'start', args: [id] }); };
