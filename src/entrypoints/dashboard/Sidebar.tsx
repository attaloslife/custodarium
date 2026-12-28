import { useState } from 'preact/hooks';
import type { FolderRecord } from '../../database';
import type { CollectionCounts, CollectionKey, SystemCollection } from '../../dashboard/filters';
import { buildFolderTree, type FolderTreeNode } from '../../dashboard/filters';

interface SidebarProps {
  folders: FolderRecord[];
  counts: CollectionCounts;
  collection: CollectionKey;
  collapsedFolders: Set<string>;
  onSelect: (collection: CollectionKey) => void;
  onToggleFolder: (folderId: string) => void;
  onNewFolder: (parentId: string | null) => void;
  onRenameFolder: (folder: FolderRecord) => void;
  onDeleteFolder: (folder: FolderRecord) => void;
  onDropProductOnFolder: (productId: string, folderId: string) => void;
  onDropProductOnSystem: (
    productId: string,
    collection: Exclude<SystemCollection, 'all'>,
  ) => void;
  width: number;
  onWidthChange: (width: number) => void;
}

const SYSTEM_ITEMS: Array<{ key: SystemCollection; label: string }> = [
  { key: 'all', label: 'All products' },
  { key: 'favourites', label: 'Favourites' },
  { key: 'unsorted', label: 'Unsorted' },
  { key: 'archived', label: 'Archive' },
  { key: 'trash', label: 'Trash' },
];

const MIN_WIDTH = 190;
const MAX_WIDTH = 360;

export function Sidebar({
  folders,
  counts,
  collection,
  collapsedFolders,
  onSelect,
  onToggleFolder,
  onNewFolder,
  onRenameFolder,
  onDeleteFolder,
  onDropProductOnFolder,
  onDropProductOnSystem,
  width,
  onWidthChange,
}: SidebarProps) {
  const [dragOverFolderId, setDragOverFolderId] = useState<string | null>(null);
  const tree = buildFolderTree(folders);
  const selectedFolderId = collection.startsWith('folder:')
    ? collection.slice('folder:'.length)
    : null;

  function startResize(event: PointerEvent): void {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = width;
    const handleMove = (moveEvent: PointerEvent) => {
      const next = Math.min(MAX_WIDTH, Math.max(MIN_WIDTH, startWidth + moveEvent.clientX - startX));
      onWidthChange(next);
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  }

  function handleResizeKey(event: KeyboardEvent): void {
    if (event.key === 'ArrowLeft') {
      event.preventDefault();
      onWidthChange(Math.max(MIN_WIDTH, width - 16));
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      onWidthChange(Math.min(MAX_WIDTH, width + 16));
    } else if (event.key === 'Home') {
      event.preventDefault();
      onWidthChange(MIN_WIDTH);
    } else if (event.key === 'End') {
      event.preventDefault();
      onWidthChange(MAX_WIDTH);
    }
  }

  function renderFolder(node: FolderTreeNode) {
    const { folder, depth } = node;
    const hasChildren = node.children.length > 0;
    const collapsed = collapsedFolders.has(folder.id);
    const key = `folder:${folder.id}` as CollectionKey;
    const active = collection === key;
    const count = counts.folders[folder.id] ?? 0;
    return (
      <li key={folder.id}>
        <div
          class={`sidebar__folder-row ${active ? 'is-active' : ''} ${
            dragOverFolderId === folder.id ? 'is-drop-target' : ''
          }`}
          style={{ paddingLeft: `${0.5 + depth * 0.9}rem` }}
          onDragOver={(event) => {
            if (!event.dataTransfer?.types.includes('application/x-custodarium-product')) return;
            event.preventDefault();
            event.dataTransfer.dropEffect = 'move';
            if (dragOverFolderId !== folder.id) setDragOverFolderId(folder.id);
          }}
          onDragLeave={(event) => {
            if (
              event.relatedTarget instanceof Node &&
              event.currentTarget.contains(event.relatedTarget)
            ) {
              return;
            }
            if (dragOverFolderId === folder.id) setDragOverFolderId(null);
          }}
          onDrop={(event) => {
            event.preventDefault();
            setDragOverFolderId(null);
            const productId =
              event.dataTransfer?.getData('application/x-custodarium-product') || '';
            if (productId) onDropProductOnFolder(productId, folder.id);
          }}
        >
          {hasChildren ? (
            <button
              type="button"
              class="sidebar__toggle"
              aria-label={`${collapsed ? 'Expand' : 'Collapse'} ${folder.name}`}
              aria-expanded={!collapsed}
              onClick={() => onToggleFolder(folder.id)}
            >
              {collapsed ? '▸' : '▾'}
            </button>
          ) : (
            <span class="sidebar__toggle-spacer" aria-hidden="true" />
          )}
          <button
            type="button"
            class="sidebar__item sidebar__folder-button"
            aria-current={active ? 'true' : undefined}
            onClick={() => onSelect(key)}
          >
            <span class="sidebar__label">{folder.name}</span>
            <span class="sidebar__count">{count}</span>
          </button>
          {active ? (
            <span class="sidebar__folder-actions">
              <button
                type="button"
                class="sidebar__mini-button"
                aria-label={`Rename folder ${folder.name}`}
                onClick={() => onRenameFolder(folder)}
              >
                Rename
              </button>
              <button
                type="button"
                class="sidebar__mini-button"
                aria-label={`Delete folder ${folder.name}`}
                onClick={() => onDeleteFolder(folder)}
              >
                Delete
              </button>
            </span>
          ) : null}
        </div>
        {hasChildren && !collapsed ? (
          <ul class="sidebar__list sidebar__list--nested">
            {node.children.map((child) => renderFolder(child))}
          </ul>
        ) : null}
      </li>
    );
  }

  return (
    <aside class="sidebar" aria-label="Library navigation">
      <nav class="sidebar__nav">
        <p class="sidebar__heading">Library</p>
        <ul class="sidebar__list">
          {SYSTEM_ITEMS.map((item) => {
            const active = collection === item.key;
            const droppable = item.key !== 'all';
            const dropKey = `system:${item.key}`;
            return (
              <li
                key={item.key}
                class={
                  droppable && dragOverFolderId === dropKey
                    ? 'sidebar__system-row is-drop-target'
                    : 'sidebar__system-row'
                }
                onDragOver={
                  droppable
                    ? (event) => {
                        if (
                          !event.dataTransfer?.types.includes(
                            'application/x-custodarium-product',
                          )
                        ) {
                          return;
                        }
                        event.preventDefault();
                        event.dataTransfer.dropEffect = 'move';
                        if (dragOverFolderId !== dropKey) {
                          setDragOverFolderId(dropKey);
                        }
                      }
                    : undefined
                }
                onDragLeave={
                  droppable
                    ? (event) => {
                        if (
                          event.relatedTarget instanceof Node &&
                          event.currentTarget.contains(event.relatedTarget)
                        ) {
                          return;
                        }
                        if (dragOverFolderId === dropKey) {
                          setDragOverFolderId(null);
                        }
                      }
                    : undefined
                }
                onDrop={
                  droppable
                    ? (event) => {
                        event.preventDefault();
                        setDragOverFolderId(null);
                        const productId =
                          event.dataTransfer?.getData('application/x-custodarium-product') ||
                          '';
                        if (productId && item.key !== 'all') {
                          onDropProductOnSystem(productId, item.key);
                        }
                      }
                    : undefined
                }
              >
                <button
                  type="button"
                  class={`sidebar__item ${active ? 'is-active' : ''}`}
                  aria-current={active ? 'true' : undefined}
                  onClick={() => onSelect(item.key)}
                >
                  <span class="sidebar__label">{item.label}</span>
                  <span class="sidebar__count">{counts[item.key]}</span>
                </button>
              </li>
            );
          })}
        </ul>

        <div class="sidebar__section-heading">
          <p class="sidebar__heading">Folders</p>
          <button
            type="button"
            class="sidebar__new-button"
            onClick={() => onNewFolder(selectedFolderId)}
          >
            + New
          </button>
        </div>
        {tree.length === 0 ? (
          <p class="sidebar__empty muted">No folders yet.</p>
        ) : (
          <ul class="sidebar__list sidebar__tree">{tree.map((node) => renderFolder(node))}</ul>
        )}
      </nav>
      <div
        class="sidebar__resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="Resize folder sidebar"
        aria-valuemin={MIN_WIDTH}
        aria-valuemax={MAX_WIDTH}
        aria-valuenow={Math.round(width)}
        aria-valuetext={`${Math.round(width)} pixels`}
        tabIndex={0}
        onPointerDown={startResize}
        onKeyDown={handleResizeKey}
      />
    </aside>
  );
}
