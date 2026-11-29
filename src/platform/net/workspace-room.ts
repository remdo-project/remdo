// Workspace rooms are named apart from editor documents, whose IDs share their alphabet.
const WORKSPACE_ROOM_PREFIX = 'workspace:';

export const workspaceRoom = (workspaceId: string) => `${WORKSPACE_ROOM_PREFIX}${workspaceId}`;

export const workspaceOfRoom = (room: string) => (room.startsWith(WORKSPACE_ROOM_PREFIX) ? room.slice(WORKSPACE_ROOM_PREFIX.length) : null);
