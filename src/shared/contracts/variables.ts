/** Who is asking for a variable: the human at the panel, or the model. */
export type VariableActor = 'human' | 'ai'

/** What the model may do with one variable; the human panel always has all three. */
export interface VariablePermissions {
  /** Whether the value may be read; while false the wire carries a mask instead. */
  read: boolean
  /** Whether the label, description, or value may be changed. */
  write: boolean
  /** Whether the variable may be removed. */
  delete: boolean
}

/** Who created the variable. */
export type VariableSource = 'plugin' | 'manual' | 'ai'

/** One variable as a list row, already filtered for the asking actor. */
export interface VariableSummaryInfo {
  /** POSIX-style name; also the `{{name}}` token and the credential reference. */
  name: string
  label: string
  description: string
  source: VariableSource
  /** Whether the credential store currently holds a value. */
  configured: boolean
  /**
   * Why `configured` has its value: the store answered that no value exists
   * (`missing`), or the store itself could not be read (`unavailable`).
   */
  credential: 'present' | 'missing' | 'unavailable'
  /** Provider-masked preview, safe for every actor. */
  masked: string
  /** The value, only when the asking actor may read it. */
  value?: string
  /** The model's permissions, so the human panel can show and change them. */
  permissions: VariablePermissions
  /** The asking actor's own effective permissions; a human always has all three. */
  can: VariablePermissions
  createdAt: string
  updatedAt: string
}

/** `GET /dsh-tool-manage/variables` answer. */
export interface VariableListResult {
  variables: VariableSummaryInfo[]
  warnings: string[]
}

/** `POST /dsh-tool-manage/variable/save` request. */
export interface VariableSaveRequest {
  /** The variable's name; a new name creates a variable, an existing one edits it. */
  name: string
  label?: string
  description?: string
  /** New value; absent leaves the stored value alone, an empty string clears it. */
  value?: string
  /** The model's permissions; only the human panel may change them. */
  permissions?: Partial<VariablePermissions>
}

/** `POST /dsh-tool-manage/variable/delete` request. */
export interface VariableDeleteRequest {
  name: string
}
