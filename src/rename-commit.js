export async function commitRename(changes, write) {
  const completed = [];
  try {
    for (const change of changes) {
      await write(change.name, change.before, change.after);
      completed.push(change);
    }
  } catch (cause) {
    const unrestored = [];
    for (const { name, before, after } of completed.reverse()) {
      try {
        await write(name, after, before);
      } catch {
        unrestored.push(name);
      }
    }
    const error = new Error('Could not apply the collection rename.', { cause });
    error.unrestored = unrestored;
    throw error;
  }
}
