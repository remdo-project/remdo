import { useId } from 'react';
import type { ReactNode } from 'react';
import { TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import { HighlightedText, SearchResultRow } from '../SearchResultRow';
import { searchResultAccessibleName } from '../search-result-name';
import type { DocumentSearchModel, SearchResultEntry, WorkspaceNotesStatus } from '../useDocumentSearchModel';
import type { WorkspaceEntry } from '../workspaces/use-workspaces';

export function DocumentSearchInput({ model }: { model: DocumentSearchModel }) {
  return (
    <TextInput
      aria-label="Search document"
      aria-activedescendant={model.searchModeActive ? model.activeResultOptionId : undefined}
      aria-autocomplete="list"
      aria-controls={model.searchModeActive ? model.searchResultsListboxId : undefined}
      aria-expanded={model.searchModeActive}
      aria-haspopup="listbox"
      className="document-header-search remdo-interaction-surface"
      leftSection={<IconSearch aria-hidden="true" size={14} />}
      onBlur={model.handleSearchBlur}
      onChange={model.handleSearchChange}
      onCompositionEnd={model.handleSearchCompositionEnd}
      onCompositionStart={model.handleSearchCompositionStart}
      onFocus={model.handleSearchFocus}
      onKeyDown={model.handleSearchKeyDown}
      placeholder={model.searchModeActive ? '' : 'Search'}
      ref={model.searchInputRef}
      role="combobox"
      size="xs"
      value={model.searchQuery}
    />
  );
}

const workspaceDescription = (workspace: WorkspaceEntry) => (
  workspace.getSharing() === 'shared-with-you' ? 'Workspace · Shared with you' : 'Workspace'
);

function Truncation({ count }: { count: number }) {
  return (
    <li
      className="document-search-results-truncation"
      data-search-result-truncation
      role="presentation"
    >
      {`Showing the first ${count} — refine your search`}
    </li>
  );
}

const WORKSPACE_NOTES_STATUS: Record<NonNullable<WorkspaceNotesStatus>, string> = {
  pending: 'Searching other workspaces…',
  offline: 'Other workspaces need a connection',
  failed: 'Could not search other workspaces',
};

function StatusRow({ text }: { text: string }) {
  return (
    <li className="document-search-results-truncation" data-search-result-status role="presentation">
      {text}
    </li>
  );
}

function ResultGroup({ label, children }: { label: string | null; children: ReactNode }) {
  const labelId = useId();
  if (!label) {
    return children;
  }
  return (
    <li aria-labelledby={labelId} className="document-search-results-group" role="group">
      <div className="document-search-results-group-label" id={labelId}>{label}</div>
      <ol className="document-search-results-group-list" role="presentation">{children}</ol>
    </li>
  );
}

function ResultOption({ model, entry, label, accessibleName, hasChildren = false, children }: {
  model: DocumentSearchModel;
  entry: SearchResultEntry;
  label: string;
  accessibleName: string;
  hasChildren?: boolean;
  children: ReactNode;
}) {
  const isActive = entry.key === model.highlightedResultKey;
  return (
    <li
      aria-label={accessibleName}
      aria-selected={isActive}
      className="document-search-results-item"
      data-search-result-active={isActive ? 'true' : undefined}
      data-search-result-has-children={hasChildren ? 'true' : undefined}
      data-search-result-item
      data-search-result-label={label}
      data-search-result-workspace={entry.kind === 'workspace' ? 'true' : undefined}
      id={entry.optionId}
      onClick={(event) => model.handleResultClick(event, entry)}
      onMouseDown={(event) => {
        event.preventDefault();
      }}
      onMouseEnter={() => model.handleSearchResultPointerEnter(entry.key)}
      role="option"
    >
      {children}
    </li>
  );
}

export function DocumentSearchResults({ model }: { model: DocumentSearchModel }) {
  if (!model.searchModeActive) {
    return null;
  }
  const notes = model.results.filter((entry) => entry.kind === 'note');
  const workspaces = model.results.filter((entry) => entry.kind === 'workspace');
  const workspaceNotes = model.results.filter((entry) => entry.kind === 'workspaceNote');

  return (
    <section
      aria-busy={model.searchResultsPending || undefined}
      className="document-search-results"
      data-testid="document-search-results"
      ref={model.searchResultsRef}
    >
      <ol
        aria-label="Search results"
        className="document-search-results-list"
        id={model.searchResultsListboxId}
        role="listbox"
      >
        <ResultGroup label={model.noteResultsLabel}>
          {notes.map((entry) => {
            const { result } = entry;
            return (
              <ResultOption
                accessibleName={searchResultAccessibleName(result, model.searchQuery)}
                entry={entry}
                hasChildren={result.childPreview.totalCount > 0}
                key={entry.key}
                label={result.note.text}
                model={model}
              >
                <SearchResultRow
                  result={result}
                  onSelectAncestor={model.handleAncestorClick}
                  query={model.searchQuery}
                />
              </ResultOption>
            );
          })}
          {model.hasMoreResults ? <Truncation count={notes.length} /> : null}
        </ResultGroup>
        {model.results.length === 0 && !model.searchResultsPending && model.workspaceNotesStatus === null ? (
          <li
            aria-disabled="true"
            aria-selected="false"
            className="document-search-results-empty"
            role="option"
          >
            {model.searchQuery.length > 0 ? 'No matches' : 'No notes'}
          </li>
        ) : null}
        {workspaces.length > 0 ? (
          <ResultGroup label="Workspaces">
            {workspaces.map((entry) => {
              const description = workspaceDescription(entry.workspace);
              return (
                <ResultOption accessibleName={`${entry.label}, ${description}`} entry={entry} key={entry.key} label={entry.label} model={model}>
                  <div className="document-search-result-match">
                    <HighlightedText query={model.searchQuery} text={entry.label} />
                  </div>
                  <div className="document-search-result-body">{description}</div>
                </ResultOption>
              );
            })}
            {model.hasMoreWorkspaceResults ? <Truncation count={workspaces.length} /> : null}
          </ResultGroup>
        ) : null}
        {workspaceNotes.length > 0 || model.workspaceNotesStatus ? (
          <ResultGroup label="Other workspaces">
            {workspaceNotes.map((entry) => {
              const { result } = entry.match;
              return (
                <ResultOption
                  accessibleName={searchResultAccessibleName(result, model.searchQuery)}
                  entry={entry}
                  hasChildren={result.childPreview.totalCount > 0}
                  key={entry.key}
                  label={result.note.text}
                  model={model}
                >
                  <SearchResultRow
                    result={result}
                    onSelectAncestor={model.handleWorkspaceNoteAncestorClick}
                    query={model.searchQuery}
                  />
                </ResultOption>
              );
            })}
            {model.hasMoreWorkspaceNoteResults ? <Truncation count={workspaceNotes.length} /> : null}
            {model.workspaceNotesStatus ? <StatusRow text={WORKSPACE_NOTES_STATUS[model.workspaceNotesStatus]} /> : null}
          </ResultGroup>
        ) : null}
      </ol>
    </section>
  );
}
