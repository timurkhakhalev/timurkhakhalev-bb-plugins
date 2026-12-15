/** Project and age for a search-palette row, read from the props bb's row
 *  element carries (`children.props.row`). Null when the shape is not there. */
export function paletteMetaOf(props: unknown): { project: string | null; age: string | null } | null {
  const row = (props as { children?: { props?: { row?: unknown } } } | null)?.children?.props?.row;
  if (!row || typeof row !== "object") return null;
  const { projectName, relativeTime } = row as { projectName?: unknown; relativeTime?: unknown };
  const project = typeof projectName === "string" && projectName ? projectName : null;
  const age = typeof relativeTime === "string" && relativeTime ? relativeTime : null;
  return project || age ? { project, age } : null;
}
