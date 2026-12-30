export interface CreatedGroup {
  id: string;
  name: string;
  biome: string;
  mode: string;
  invite_code: string;
  target_amount: number;
  current_amount: number;
}

export function groupParams(user: string, name: string, biome: string, goal: number, mode = "splitter") {
  return { p_user: user, p_name: name.trim(), p_biome: biome, p_goal: goal, p_mode: mode };
}

export function newGroup(room: CreatedGroup) {
  return {
    id: room.id,
    name: room.name,
    biome: room.biome,
    mode: room.mode,
    inviteCode: room.invite_code,
    targetAmount: room.target_amount,
    target_amount: room.target_amount,
    currentAmount: room.current_amount,
    members: 1,
    balance: 0,
    expenses: [],
  };
}
