import { TextInput } from '@mantine/core';
import { IconSearch } from '@tabler/icons-react';
import type { EditorNoteSnapshot } from '#note-sdk';
import {
  UNTITLED_LABEL,
  formatNavigationLabel,
  normalizeNavigationLabel,
} from '#client/ui/navigation-label';
import { HighlightedText, SearchResultRow } from '../SearchResultRow';
import { bodySnippet } from '#client/search/body-snippet';
import { noteResultKey, workspaceResultKey } from '../useDocumentSearchModel';
import type { DocumentSearchModel } from '../useDocumentSearchModel';
import type { WorkspaceEntry } from '../workspaces/use-workspaces';

function buildSearchResultAccessibleName(
  text: string,
  path: readonly EditorNoteSnapshot[],
  body: string | null,
  query: string,
): string {
  const name = normalizeNavigationLabel(text) || UNTITLED_LABEL;
  const ancestors = path.slice(0, -1);
  // The visible body preview is inside this option, whose aria-label replaces
  // its contents for assistive tech — so a note matched only on its body would
  // otherwise be announced with no sign of why it matched.
  const preview = body ? bodySnippet(body, query) : '';
  const withBody = preview.length > 0 ? `${name}, ${preview}` : name;
  if (ancestors.length === 0) {
    return withBody;
  }
  const context = ancestors
    .map((item) => normalizeNavigationLabel(item.text) || UNTITLED_LABEL)
    .join(' / ');
  return `${withBody}, in ${context}`;
}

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

function GroupLabel({ children }: { children: string }) {
  return <li className="document-search-results-group-label" role="presentation">{children}</li>;
}

/** `documentLabel` names the note results when workspace results follow them. */
export function DocumentSearchResults({ model, documentLabel }: { model: DocumentSearchModel; documentLabel?: string }) {
  if (!model.searchModeActive) {
    return null;
  }
  const grouped = model.workspaceResults.length > 0;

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
        {grouped && model.flatResults.length > 0 && documentLabel ? <GroupLabel>{`In ${documentLabel}`}</GroupLabel> : null}
        {model.flatResults.length > 0 ? model.flatResults.map((result) => {
          const hasChildren = result.childPreview.totalCount > 0;
          const key = noteResultKey(result.note.id);
          const isActive = key === model.highlightedResultKey;
          return (
            <li
              aria-label={buildSearchResultAccessibleName(result.note.text, result.path, result.note.body, model.searchQuery)}
              aria-selected={isActive}
              className="document-search-results-item"
              data-search-result-active={isActive ? 'true' : undefined}
              data-search-result-has-children={hasChildren ? 'true' : undefined}
              data-search-result-item
              data-search-result-label={result.note.text}
              id={model.resultOptionId(key)}
              key={key}
              onClick={(event) => model.handleSearchResultClick(event, result.note.id)}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onMouseEnter={() => model.handleSearchResultPointerEnter(key)}
              role="option"
            >
              <SearchResultRow
                result={result}
                onSelectAncestor={model.handleSearchResultClick}
                query={model.searchQuery}
              />
            </li>
          );
        }) : model.searchResultsPending || grouped ? null : (
          <li
            aria-disabled="true"
            aria-selected="false"
            className="document-search-results-empty"
            role="option"
          >
            {model.searchQuery.length > 0 ? 'No matches' : 'No notes'}
          </li>
        )}
        {model.hasMoreResults ? <Truncation count={model.flatResults.length} /> : null}
        {grouped ? <GroupLabel>Workspaces</GroupLabel> : null}
        {model.workspaceResults.map((workspace) => {
          const key = workspaceResultKey(workspace);
          const isActive = key === model.highlightedResultKey;
          const label = formatNavigationLabel(workspace.getText(), Number.POSITIVE_INFINITY);
          const description = workspaceDescription(workspace);
          return (
            <li
              aria-label={`${label}, ${description}`}
              aria-selected={isActive}
              className="document-search-results-item"
              data-search-result-active={isActive ? 'true' : undefined}
              data-search-result-item
              data-search-result-label={label}
              data-search-result-workspace
              id={model.resultOptionId(key)}
              key={key}
              onClick={(event) => model.handleWorkspaceResultClick(event, workspace)}
              onMouseDown={(event) => {
                event.preventDefault();
              }}
              onMouseEnter={() => model.handleSearchResultPointerEnter(key)}
              role="option"
            >
              <div className="document-search-result-match">
                <HighlightedText query={model.searchQuery} text={label} />
              </div>
              <div className="document-search-result-body">{description}</div>
            </li>
          );
        })}
        {model.hasMoreWorkspaceResults ? <Truncation count={model.workspaceResults.length} /> : null}
      </ol>
    </section>
  );
}
