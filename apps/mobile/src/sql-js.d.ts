declare module 'sql.js/dist/sql-wasm-browser.js' {
  type Value = string | number | null
  type Statement = { step(): boolean; getAsObject(): Record<string, Value>; free(): void }
  type Database = { run(sql: string, params?: Value[]): void; prepare(sql: string, params?: Value[]): Statement }
  export default function init(options: { locateFile(name: string): string }): Promise<{ Database: new () => Database }>
}
