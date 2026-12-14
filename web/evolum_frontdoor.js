import { app } from '../../scripts/app.js';

const sourcePathCache = {};
const imageMetaCache = {};
let projectDetails = {};

const fetchPatched = (originalFetch) => {
    return async (...args) => {
        const [url, options] = args;
        if (options && options.method === 'POST' && url.includes('/director_gate/suggest_prompt')) {
            const payload = JSON.parse(options.body);
            const mergedPayload = {
                ...payload,
                project_context: projectDetails,
                image_meta: payload.body?.image_name ? imageMetaCache[payload.body.image_name] : undefined
            };
            options.body = JSON.stringify(mergedPayload);
        }
        return originalFetch(...args);
    };
};

window.__evolumFetchPatched = fetchPatched(window.fetch);

const openProjectDetailsModal = async () => {
    const response = await fetch('/evolum/project/details');
    const res = await response.json();
    projectDetails = res.details || res;
    if (!projectDetails) {
        projectDetails = JSON.parse(localStorage.getItem('evolum_project_details_v1')) || {};
    }

    const modal = document.createElement('div');
    modal.style.backgroundColor = '#0d1117';
    modal.innerHTML = `
        <div>
            <h2>Project Details</h2>
            <input type="text" placeholder="Project Title" value="${projectDetails.title || ''}" />
            <textarea placeholder="World / Visual Style Notes">${projectDetails.visualStyleNotes || ''}</textarea>
            <textarea placeholder="Style / Camera Notes">${projectDetails.cameraNotes || ''}</textarea>
            <div id="characters-section"></div>
            <button id="add-character">+ Add Character</button>
            <button id="save-details">Save Details</button>
            <button id="clear-all">Clear All</button>
            <button id="cancel">Cancel</button>
        </div>
    `;
    document.body.appendChild(modal);

    document.getElementById('add-character').addEventListener('click', addCharacterRow);
    document.getElementById('save-details').addEventListener('click', saveProjectDetails);
    document.getElementById('clear-all').addEventListener('click', clearAllFields);
    document.getElementById('cancel').addEventListener('click', () => modal.remove());

    loadCharacterRows();
};

const addCharacterRow = () => {
    const row = document.createElement('div');
    row.innerHTML = `
        <input type="text" placeholder="Name" />
        <input type="text" placeholder="Voice ID" />
        <input type="text" placeholder="Wardrobe" />
        <input type="text" placeholder="Notes" />
        <button class="remove-character">✕</button>
    `;
    row.querySelector('.remove-character').addEventListener('click', () => row.remove());
    document.getElementById('characters-section').appendChild(row);
};

const loadCharacterRows = () => {
    projectDetails.characters?.forEach(character => {
        const row = document.createElement('div');
        row.innerHTML = `
            <input type="text" placeholder="Name" value="${character.name || ''}" />
            <input type="text" placeholder="Voice ID" value="${character.voice_id || ''}" />
            <input type="text" placeholder="Wardrobe" value="${character.wardrobe || ''}" />
            <input type="text" placeholder="Notes" value="${character.notes || ''}" />
            <button class="remove-character">✕</button>
        `;
        row.querySelector('.remove-character').addEventListener('click', () => row.remove());
        document.getElementById('characters-section').appendChild(row);
    });
};

const saveProjectDetails = () => {
    const title = document.querySelector('input[placeholder="Project Title"]').value;
    const visualStyleNotes = document.querySelector('textarea[placeholder="World / Visual Style Notes"]').value;
    const cameraNotes = document.querySelector('textarea[placeholder="Style / Camera Notes"]').value;
    const characters = Array.from(document.querySelectorAll('#characters-section > div')).map(row => ({
        name: row.children[0].value,
        voice_id: row.children[1].value,
        wardrobe: row.children[2].value,
        notes: row.children[3].value
    }));

    const details = { title, visualStyleNotes, cameraNotes, characters };
    fetch('/evolum/project/details', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(details)
    }).then(() => {
        localStorage.setItem('evolum_project_details_v1', JSON.stringify(details));
        modal.remove();
    });
};

const clearAllFields = () => {
    document.querySelector('input[placeholder="Project Title"]').value = '';
    document.querySelector('textarea[placeholder="World / Visual Style Notes"]').value = '';
    document.querySelector('textarea[placeholder="Style / Camera Notes"]').value = '';
    document.getElementById('characters-section').innerHTML = '';
};

const pickImageFolder = async () => {
    const response = await fetch('/evolum/folder/pick', { method: 'POST' });
    const data = await response.json();
    if (data.ok && data.folder && !data.cancelled) {
        loadFolderPage(data.folder, 1);
    }
};

const loadFolderPage = async (folder, page) => {
    const response = await fetch('/evolum/folder/scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ folder, page, page_size: 12, sync_to_input: true })
    });
    const { images, total } = await response.json();
    const totalPages = Math.ceil(total / 12);
    const startIndex = (page - 1) * 12 + 1;
    const endIndex = Math.min(startIndex + 11, total);

    for (let i = 1; i <= 12; i++) {
        const img = images[i - 1];
        if (img) {
            const towerNode = app.graph._nodes.find(n => n.title.match(/^T(\d{2})\s*\/\//i));
            if (towerNode) {
                towerNode.LoadImage.image = img.comfy_name;
                sourcePathCache[img.comfy_name] = img.source_path;
                imageMetaCache[img.comfy_name] = img.meta || {};
                towerNode.mode = 0;
            }
        } else {
            towerNode.mode = 4;
        }
    }
    app.graph.setDirtyCanvas(true, true);
    window.dispatchEvent(new CustomEvent('evolum:deck-refresh'));

    const paginationBar = document.querySelector('[data-evolum-fd-bar="1"]');
    paginationBar.innerHTML = `
        <span>${folder.split('/').pop()}</span>
        <span>Shots ${startIndex}–${endIndex} of ${total}</span>
        <button ${page === 1 ? 'disabled' : ''}>◀ Prev</button>
        <span>Page ${page} / ${totalPages}</span>
        <button ${page === totalPages ? 'disabled' : ''}>Next ▶</button>
        <button>✕</button>
    `;
};

const openImageMetaModal = async (comfyName, sourcePath) => {
    const response = await fetch(`/evolum/image/meta?filename=${comfyName}&source_path=${sourcePath}`);
    const meta = await response.json();
    const mergedMeta = { ...meta, ...imageMetaCache[comfyName] };

    const modal = document.createElement('div');
    modal.innerHTML = `
        <h2>${comfyName}</h2>
        <select id="quick-fill-select"></select>
        <input type="text" placeholder="Character" value="${mergedMeta.character || ''}" />
        <input type="text" placeholder="Wardrobe" value="${mergedMeta.wardrobe || ''}" />
        <input type="text" placeholder="Scene" value="${mergedMeta.scene || ''}" />
        <input type="text" placeholder="Action" value="${mergedMeta.action || ''}" />
        <input type="text" placeholder="Voice ID" value="${mergedMeta.voice_id || ''}" />
        <input type="text" placeholder="Notes" value="${mergedMeta.notes || ''}" />
        <button id="save-image-meta">Save to Image</button>
    `;
    document.body.appendChild(modal);

    const quickFillSelect = document.getElementById('quick-fill-select');
    projectDetails.characters.forEach(character => {
        const option = document.createElement('option');
        option.value = character.name;
        option.textContent = character.name;
        quickFillSelect.appendChild(option);
    });

    quickFillSelect.addEventListener('change', () => {
        const selectedCharacter = projectDetails.characters.find(c => c.name === quickFillSelect.value);
        if (selectedCharacter) {
            document.querySelector('input[placeholder="Character"]').value = selectedCharacter.name;
            document.querySelector('input[placeholder="Wardrobe"]').value = selectedCharacter.wardrobe;
            document.querySelector('input[placeholder="Voice ID"]').value = selectedCharacter.voice_id;
        }
    });

    document.getElementById('save-image-meta').addEventListener('click', () => {
        const metaToSave = {
            filename: comfyName,
            source_path: sourcePath || sourcePathCache[comfyName] || '',
            meta: {
                character: document.querySelector('input[placeholder="Character"]').value,
                wardrobe: document.querySelector('input[placeholder="Wardrobe"]').value,
                scene: document.querySelector('input[placeholder="Scene"]').value,
                action: document.querySelector('input[placeholder="Action"]').value,
                voice_id: document.querySelector('input[placeholder="Voice ID"]').value,
                notes: document.querySelector('input[placeholder="Notes"]').value
            }
        };
        fetch('/evolum/image/meta', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(metaToSave)
        }).then(() => {
            imageMetaCache[comfyName] = metaToSave.meta;
            modal.remove();
        });
    });
};

const injectIntoDirectorDeck = () => {
    const observer = new MutationObserver(() => {
        const actionBar = document.querySelector('[data-evolum-action-bar="1"]') || document.querySelector('button:contains("Auto-Prompt Armed")').parentElement;
        if (actionBar && !document.querySelector('[data-evolum-fd-btns="1"]')) {
            const projectDetailsButton = document.createElement('button');
            projectDetailsButton.textContent = '📋 Project Details';
            projectDetailsButton.addEventListener('click', openProjectDetailsModal);
            actionBar.appendChild(projectDetailsButton);

            const imageFolderButton = document.createElement('button');
            imageFolderButton.textContent = '📁 Image Folder';
            imageFolderButton.addEventListener('click', pickImageFolder);
            actionBar.appendChild(imageFolderButton);

            const paginationBar = document.createElement('div');
            paginationBar.setAttribute('data-evolum-fd-bar', '1');
            actionBar.parentElement.insertBefore(paginationBar, actionBar.nextSibling);
        }
    });
    observer.observe(document.body, { childList: true, subtree: true });
};

app.registerExtension({
    name: 'EVOLUM.FrontDoor',
    async setup() {
        injectIntoDirectorDeck();
    }
});

window.EvolumFrontDoor = {
    openProjectDetailsModal,
    pickImageFolder,
    openImageMetaModal
};
