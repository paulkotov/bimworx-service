/**
 * Workset switcher for Revit models in the Autodesk Viewer.
 *
 * The Viewer has no notion of Revit worksets, but translation keeps each
 * element's workset as an ordinary property ("Workset", or "Рабочий набор"
 * when the model was saved in a Russian Revit). The extension reads that
 * property for every element in the property-database worker, groups the
 * elements by it and adds a toolbar button with a panel to show, hide or
 * isolate each workset.
 *
 * Models without worksharing carry no such property: the button stays hidden.
 * Worksets that were closed when the model was published are not in the
 * translated model at all, so they cannot be listed.
 *
 * Loaded as a module after viewer3D.min.js; app.js loads the extension once
 * the model is in the viewer. The pure helpers are exported for tests.
 */

export const EXTENSION_ID = 'Bimworx.Worksets';

/** Property names (attribute name or display name) that hold the workset. */
export const WORKSET_PROPERTY_NAMES = ['Workset', 'Рабочий набор'];

/**
 * Runs inside the Viewer's property-database worker (executeUserFunction), so
 * it must stay self-contained: the Viewer serialises it to a string and the
 * worker looks it up by the name `userFunction`. No closures, no imports.
 *
 * @param {object} pdb the worker-side property database
 * @param {string[]} names property names that hold the workset
 * @returns {Record<string, number[]> | null} dbIds per workset name, or null
 *   when the model has no workset property at all
 */
export function userFunction(pdb, names) {
  const attrIds = new Set();
  pdb.enumAttributes((attrId, attrDef) => {
    if (names.includes(attrDef.name) || names.includes(attrDef.displayName)) {
      attrIds.add(attrId);
    }
  });
  if (attrIds.size === 0) return null;

  const groups = {};
  pdb.enumObjects((dbId) => {
    let found = false;
    pdb.enumObjectProperties(dbId, (attrId, valueId) => {
      if (found || !attrIds.has(attrId)) return false;
      found = true;
      const value = String(pdb.getAttrValue(attrId, valueId) ?? '').trim();
      if (value) {
        (groups[value] = groups[value] || []).push(dbId);
      }
      return true; // stop enumerating this object's properties
    });
  });
  return groups;
}

/**
 * Keeps only model elements (leaf nodes of the object tree: family types and
 * other non-geometry records also carry a workset) and sorts worksets by name.
 *
 * @param {Record<string, number[]> | null} groups result of userFunction
 * @param {(dbId: number) => boolean} isElement
 * @returns {{ name: string, dbIds: number[] }[]}
 */
export const buildWorksetList = (groups, isElement) => {
  if (!groups) return [];
  return Object.entries(groups)
    .map(([name, dbIds]) => ({ name, dbIds: dbIds.filter(isElement) }))
    .filter((workset) => workset.dbIds.length > 0)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
};

// ── Viewer extension ─────────────────────────────────────

const ICON_SVG =
  '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" ' +
  'stroke="currentColor" stroke-width="1.6" stroke-linejoin="round">' +
  '<path d="M12 3 3 7.5 12 12l9-4.5L12 3Z"/>' +
  '<path d="m3 12 9 4.5 9-4.5"/>' +
  '<path d="m3 16.5 9 4.5 9-4.5"/></svg>';

const whenObjectTreeReady = (viewer, model) =>
  new Promise((resolve, reject) => {
    const tree = model.getInstanceTree();
    if (tree) {
      resolve(tree);
      return;
    }
    const { OBJECT_TREE_CREATED_EVENT, OBJECT_TREE_UNAVAILABLE_EVENT } = Autodesk.Viewing;
    const cleanup = () => {
      viewer.removeEventListener(OBJECT_TREE_CREATED_EVENT, onCreated);
      viewer.removeEventListener(OBJECT_TREE_UNAVAILABLE_EVENT, onUnavailable);
    };
    const onCreated = (event) => {
      if (event.model !== model) return;
      cleanup();
      resolve(model.getInstanceTree());
    };
    const onUnavailable = (event) => {
      if (event.model !== model) return;
      cleanup();
      reject(new Error('The model has no object tree.'));
    };
    viewer.addEventListener(OBJECT_TREE_CREATED_EVENT, onCreated);
    viewer.addEventListener(OBJECT_TREE_UNAVAILABLE_EVENT, onUnavailable);
  });

const leafDbIds = (tree) => {
  const leaves = new Set();
  tree.enumNodeChildren(
    tree.getRootId(),
    (dbId) => {
      if (tree.getChildCount(dbId) === 0) leaves.add(dbId);
    },
    true,
  );
  return leaves;
};

const registerWorksetsExtension = (Viewing) => {
  class WorksetsPanel extends Viewing.UI.DockingPanel {
    constructor(viewer, worksets, onChange) {
      super(viewer.container, 'bimworx-worksets-panel', 'Worksets', {
        addFooter: false,
      });
      this.viewer = viewer;
      this.worksets = worksets;
      this.onChange = onChange;
      this.container.classList.add('worksets-panel');
      this.container.style.width = '320px';
      this.container.style.height = '420px';
      this.container.style.top = '10px';
      this.container.style.left = '10px';
      this.render();
    }

    render() {
      this.createScrollContainer({ left: false, heightAdjustment: 45 });

      const actions = document.createElement('div');
      actions.className = 'worksets-panel__actions';
      actions.append(
        this.actionButton('Show all', () => this.onChange({ type: 'all', visible: true })),
        this.actionButton('Hide all', () => this.onChange({ type: 'all', visible: false })),
      );

      const list = document.createElement('ul');
      list.className = 'worksets-panel__list';
      this.checkboxes = new Map();
      for (const workset of this.worksets) {
        const item = document.createElement('li');
        item.className = 'worksets-panel__item';

        const label = document.createElement('label');
        label.className = 'worksets-panel__label';
        const checkbox = document.createElement('input');
        checkbox.type = 'checkbox';
        checkbox.checked = true;
        checkbox.addEventListener('change', () =>
          this.onChange({ type: 'toggle', name: workset.name, visible: checkbox.checked }),
        );
        const name = document.createElement('span');
        name.className = 'worksets-panel__name';
        name.textContent = workset.name;
        name.title = workset.name;
        const count = document.createElement('span');
        count.className = 'worksets-panel__count';
        count.textContent = String(workset.dbIds.length);
        label.append(checkbox, name, count);

        const only = this.actionButton('Only', () =>
          this.onChange({ type: 'only', name: workset.name }),
        );
        only.classList.add('worksets-panel__only');
        only.title = `Show only "${workset.name}"`;

        item.append(label, only);
        list.append(item);
        this.checkboxes.set(workset.name, checkbox);
      }

      this.scrollContainer.append(actions, list);
    }

    actionButton(text, onClick) {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'worksets-panel__button';
      button.textContent = text;
      button.addEventListener('click', onClick);
      return button;
    }

    sync(visibility) {
      for (const [name, checkbox] of this.checkboxes) {
        checkbox.checked = visibility.get(name) !== false;
      }
    }
  }

  class WorksetsExtension extends Viewing.Extension {
    constructor(viewer, options) {
      super(viewer, options);
      this.worksets = [];
      this.visibility = new Map();
      this.group = null;
      this.button = null;
      this.panel = null;
    }

    load() {
      if (this.viewer.toolbar) this.createButton();
      this.loadWorksets().catch((err) => {
        console.warn('[worksets] could not read worksets:', err?.message ?? err);
      });
      return true;
    }

    unload() {
      if (this.group) this.viewer.toolbar?.removeControl(this.group);
      if (this.panel) {
        this.panel.setVisible(false);
        this.panel.uninitialize();
      }
      this.group = this.button = this.panel = null;
      return true;
    }

    onToolbarCreated() {
      this.createButton();
    }

    createButton() {
      if (this.button) return;
      this.button = new Viewing.UI.Button('bimworx-worksets-button');
      this.button.setToolTip('Worksets');
      this.button.icon.innerHTML = ICON_SVG;
      this.button.icon.classList.add('worksets-button__icon');
      this.button.onClick = () => this.togglePanel();
      // Shown once the model turns out to have worksets.
      this.button.setVisible(this.worksets.length > 0);

      this.group = new Viewing.UI.ControlGroup('bimworx-worksets-group');
      this.group.addControl(this.button);
      this.viewer.toolbar.addControl(this.group);
    }

    async loadWorksets() {
      const model = this.viewer.model;
      if (!model) return;
      const tree = await whenObjectTreeReady(this.viewer, model);
      // executeUserFunction never settles if the worker cannot load the code
      // (e.g. a CSP without blob: in script-src); fail loudly instead.
      const groups = await Promise.race([
        model.getPropertyDb().executeUserFunction(userFunction, WORKSET_PROPERTY_NAMES),
        new Promise((_, reject) =>
          setTimeout(
            () => reject(new Error('reading worksets timed out after 60 s.')),
            60_000,
          ),
        ),
      ]);

      const leaves = leafDbIds(tree);
      this.model = model;
      this.worksets = buildWorksetList(groups, (dbId) => leaves.has(dbId));
      this.visibility = new Map(this.worksets.map((w) => [w.name, true]));
      this.button?.setVisible(this.worksets.length > 0);
      console.info(
        groups
          ? `[worksets] ${this.worksets.length} worksets found.`
          : '[worksets] the model has no workset property.',
      );
    }

    togglePanel() {
      if (!this.panel) {
        this.panel = new WorksetsPanel(this.viewer, this.worksets, (change) =>
          this.applyChange(change),
        );
        this.panel.addVisibilityListener((visible) =>
          this.button.setState(
            visible ? Viewing.UI.Button.State.ACTIVE : Viewing.UI.Button.State.INACTIVE,
          ),
        );
      }
      this.panel.setVisible(!this.panel.isVisible());
    }

    setWorksetVisible(workset, visible) {
      if (visible) this.viewer.show(workset.dbIds, this.model);
      else this.viewer.hide(workset.dbIds, this.model);
      this.visibility.set(workset.name, visible);
    }

    applyChange(change) {
      for (const workset of this.worksets) {
        if (change.type === 'all') {
          this.setWorksetVisible(workset, change.visible);
        } else if (change.type === 'only') {
          this.setWorksetVisible(workset, workset.name === change.name);
        } else if (change.type === 'toggle' && workset.name === change.name) {
          this.setWorksetVisible(workset, change.visible);
        }
      }
      this.panel?.sync(this.visibility);
    }
  }

  Viewing.theExtensionManager.registerExtension(EXTENSION_ID, WorksetsExtension);
};

if (globalThis.Autodesk?.Viewing) {
  registerWorksetsExtension(globalThis.Autodesk.Viewing);
}
