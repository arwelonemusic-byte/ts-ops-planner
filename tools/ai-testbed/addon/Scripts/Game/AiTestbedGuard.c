//------------------------------------------------------------------------------
// AI testbed: a squad on the game's own defend waypoint, and an enemy who
// appears close to it. Nothing of Opfor PL takes part, the mode is closed.
//
//   guard <x> <z> <radius> [mortal]        a Soviet rifle squad defends there, all round
//   intrude <one|squad> <m> <bearing> [mortal]   US soldiers appear outside the squad's ring in that
//                                          direction, that far from its closest man; 0 = in the middle
//   march <x> <z> [mortal]                 a Soviet rifle squad without orders instead: the open Opfor PL gets it
//   ambush <x> <z> [mortal|0] [quiet]      a US squad appears there, looking at the closest of them; quiet = it holds its fire
//   ambushgone                             only the US squad is gone
//   guardclear                             both are gone
//
// Unless "mortal" nobody can be hurt. Every second while they are there:
//   GUARD t= id= x= z= look= act= tgt= shots= near= off= los= known= fit=
//     near = metres to the closest enemy, off = degrees between him and where the man looks,
//     tgt = 1: he has a target, los = 1: nothing in between, known = 1: he knows of him,
//     seen = seconds since he saw any enemy, rounds = in his weapon, wpn = which one, man = who he is,
//     shots = rounds gone from his weapon since the enemy appeared, seen once a second
//   INTRUDER t= id= x= z= shots= tgt= fit=
//   GUARDGROUP act= wp= clusters=
//   FIRST t= side= id=                     a man's first shot since the enemy appeared
//------------------------------------------------------------------------------
class AiTestbedGuard
{
	protected static const ResourceName SOVIET_SQUAD = "{E552DABF3636C2AD}Prefabs/Groups/OPFOR/Group_USSR_RifleSquad.et";
	protected static const ResourceName US_SQUAD = "{DDF3799FA1387848}Prefabs/Groups/BLUFOR/Group_US_RifleSquad.et";
	protected static const ResourceName US_RIFLEMAN = "{26A9756790131354}Prefabs/Characters/Factions/BLUFOR/US_Army/Character_US_Rifleman.et";
	protected static const ResourceName EMPTY_GROUP = "{000CD338713F2B5A}Prefabs/AI/Groups/Group_Base.et";
	protected static const ResourceName WP_DEFEND = "{93291E72AC23930F}Prefabs/AI/Waypoints/AIWaypoint_Defend.et";

	protected static ref AiTestbedGuard s_Instance;

	protected int m_iTrial;
	protected SCR_AIGroup m_Guards;
	protected SCR_AIGroup m_Intruders;
	protected AIWaypoint m_Waypoint;
	protected bool m_bGuardsMortal;
	protected bool m_bIntrudersMortal;
	protected ref map<IEntity, int> m_mIds = new map<IEntity, int>();
	protected ref map<IEntity, int> m_mShots = new map<IEntity, int>();
	protected ref map<IEntity, int> m_mRounds = new map<IEntity, int>();
	protected ref map<IEntity, BaseMuzzleComponent> m_mMuzzles = new map<IEntity, BaseMuzzleComponent>();

	//--------------------------------------------------------------------------
	//! \return false when the command is not one of these
	static bool Run(notnull array<string> w)
	{
		if (w[0] != "guard" && w[0] != "intrude" && w[0] != "guardclear" && w[0] != "march" && w[0] != "ambush" && w[0] != "ambushgone")
			return false;

		if (!s_Instance)
		{
			s_Instance = new AiTestbedGuard();
			GetGame().GetCallqueue().CallLater(s_Instance.Tick, 1000, true);
		}

		if (w[0] == "guard")
			s_Instance.SpawnGuards(w[1].ToFloat(), w[2].ToFloat(), w[3].ToFloat(), w[4] == "mortal");
		else if (w[0] == "intrude")
			s_Instance.SpawnIntruders(w[1] == "squad", w[2].ToFloat(), w[3].ToFloat(), w[4] == "mortal");
		else if (w[0] == "march")
			s_Instance.SpawnMarch(Vector(w[1].ToFloat(), 0, w[2].ToFloat()), w[3] == "mortal");
		else if (w[0] == "ambush")
			s_Instance.SpawnAmbush(Vector(w[1].ToFloat(), 0, w[2].ToFloat()), w[3] == "mortal", w[4] == "quiet");
		else if (w[0] == "ambushgone")
			s_Instance.ClearIntruders();
		else
			s_Instance.Clear();

		return true;
	}

	//--------------------------------------------------------------------------
	protected IEntity Spawn(ResourceName prefab, vector pos, float yaw)
	{
		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.AnglesToMatrix(Vector(yaw, 0, 0), params.Transform);
		pos[1] = GetGame().GetWorld().GetSurfaceY(pos[0], pos[2]) + 0.2;
		params.Transform[3] = pos;
		return GetGame().SpawnEntityPrefab(Resource.Load(prefab), GetGame().GetWorld(), params);
	}

	//--------------------------------------------------------------------------
	protected void SpawnGuards(float x, float z, float radius, bool mortal)
	{
		Clear();
		m_iTrial++;
		m_bGuardsMortal = mortal;
		m_Guards = SCR_AIGroup.Cast(Spawn(SOVIET_SQUAD, Vector(x, 0, z), 0));
		m_Waypoint = AIWaypoint.Cast(Spawn(WP_DEFEND, Vector(x, 0, z), 0));
		if (!m_Guards || !m_Waypoint)
			return;

		m_Waypoint.SetCompletionRadius(radius);
		m_Guards.AddWaypoint(m_Waypoint);
	}

	//--------------------------------------------------------------------------
	protected void SpawnMarch(vector pos, bool mortal)
	{
		Clear();
		m_iTrial++;
		m_bGuardsMortal = mortal;
		m_Guards = SCR_AIGroup.Cast(Spawn(SOVIET_SQUAD, pos, 0));
	}

	//--------------------------------------------------------------------------
	protected void SpawnAmbush(vector pos, bool mortal, bool isQuiet)
	{
		array<IEntity> guards = {};
		GetMen(m_Guards, guards);
		if (guards.IsEmpty())
			return;

		IEntity closest = guards[0];
		foreach (IEntity guard : guards)
		{
			if (vector.DistanceXZ(guard.GetOrigin(), pos) < vector.DistanceXZ(closest.GetOrigin(), pos))
				closest = guard;
		}

		m_bIntrudersMortal = mortal;
		m_mShots.Clear();
		m_Intruders = SCR_AIGroup.Cast(Spawn(US_SQUAD, pos, (closest.GetOrigin() - pos).ToYaw()));
		if (isQuiet && m_Intruders && m_Intruders.GetGroupUtilityComponent())
			m_Intruders.GetGroupUtilityComponent().SetCombatMode(EAIGroupCombatMode.HOLD_FIRE);

		AiTestbed.Log(string.Format("INTRUDE trial=%1 x=%2 z=%3 near=%4", m_iTrial, pos[0].ToString(-1, 1), pos[2].ToString(-1, 1), GetNearest(pos, guards).ToString(-1, 1)));
	}

	//--------------------------------------------------------------------------
	protected void SpawnIntruders(bool isSquad, float distance, float bearing, bool mortal)
	{
		array<IEntity> guards = {};
		GetMen(m_Guards, guards);
		if (guards.IsEmpty() || !m_Waypoint)
			return;

		// Inwards from far out until somebody is that close
		vector dir = Vector(Math.Sin(bearing * Math.DEG2RAD), 0, Math.Cos(bearing * Math.DEG2RAD));
		vector pos;
		for (int m = 120; m >= 0; m--)
		{
			float far = m;
			pos = m_Waypoint.GetOrigin() + dir * far;
			if (distance > 0 && GetNearest(pos, guards) <= distance)
				break;
		}

		m_bIntrudersMortal = mortal;
		m_mShots.Clear();
		if (isSquad)
		{
			m_Intruders = SCR_AIGroup.Cast(Spawn(US_SQUAD, pos, bearing + 180));
		}
		else
		{
			SCR_AIGroup.IgnoreSpawning(true);
			m_Intruders = SCR_AIGroup.Cast(Spawn(EMPTY_GROUP, pos, 0));
			IEntity man = Spawn(US_RIFLEMAN, pos, bearing + 180);
			AIControlComponent control = AIControlComponent.Cast(man.FindComponent(AIControlComponent));
			control.ActivateAI();
			m_Intruders.AddAgent(control.GetControlAIAgent());
		}

		AiTestbed.Log(string.Format("INTRUDE trial=%1 x=%2 z=%3 near=%4 bearing=%5 centre=%6", m_iTrial, pos[0].ToString(-1, 1), pos[2].ToString(-1, 1), GetNearest(pos, guards).ToString(-1, 1), bearing, vector.DistanceXZ(pos, m_Waypoint.GetOrigin()).ToString(-1, 1)));
	}

	//--------------------------------------------------------------------------
	protected float GetNearest(vector pos, notnull array<IEntity> men)
	{
		float nearest = 999;
		foreach (IEntity man : men)
		{
			nearest = Math.Min(nearest, vector.DistanceXZ(pos, man.GetOrigin()));
		}

		return nearest;
	}

	//--------------------------------------------------------------------------
	protected void ClearIntruders()
	{
		array<IEntity> men = {};
		GetMen(m_Intruders, men);
		foreach (IEntity man : men)
		{
			SCR_EntityHelper.DeleteEntityAndChildren(man);
		}

		if (m_Intruders)
			SCR_EntityHelper.DeleteEntityAndChildren(m_Intruders);
	}

	//--------------------------------------------------------------------------
	protected void Clear()
	{
		array<IEntity> men = {};
		GetMen(m_Guards, men);
		GetMen(m_Intruders, men);
		foreach (IEntity man : men)
		{
			SCR_EntityHelper.DeleteEntityAndChildren(man);
		}

		if (m_Guards)
			SCR_EntityHelper.DeleteEntityAndChildren(m_Guards);

		if (m_Intruders)
			SCR_EntityHelper.DeleteEntityAndChildren(m_Intruders);

		if (m_Waypoint)
			SCR_EntityHelper.DeleteEntityAndChildren(m_Waypoint);

		m_mIds.Clear();
		m_mShots.Clear();
		m_mRounds.Clear();
		m_mMuzzles.Clear();
	}

	//--------------------------------------------------------------------------
	//! Adds to the list
	protected void GetMen(SCR_AIGroup group, notnull array<IEntity> men)
	{
		if (!group)
			return;

		array<AIAgent> agents = {};
		group.GetAgents(agents);
		foreach (AIAgent agent : agents)
		{
			if (agent && agent.GetControlledEntity())
				men.Insert(agent.GetControlledEntity());
		}
	}

	//--------------------------------------------------------------------------
	//! A new man: awake although no player is near, his shots are counted, nothing hurts him
	protected void Prepare(notnull SCR_AIGroup group, notnull array<IEntity> men, bool mortal)
	{
		foreach (IEntity man : men)
		{
			if (m_mIds.Contains(man))
				continue;

			m_mIds.Set(man, m_mIds.Count() + 1);
			TS_AIWakeHelper.KeepGroupAwake(group);
			SCR_DamageManagerComponent damage = SCR_DamageManagerComponent.GetDamageManager(man);
			if (damage && !mortal)
				damage.EnableDamageHandling(false);
		}
	}

	//--------------------------------------------------------------------------
	//! The engine's shot event stays silent for AI on a server
	protected void CountShots(notnull array<IEntity> men, string side)
	{
		foreach (IEntity man : men)
		{
			BaseWeaponManagerComponent weapons = BaseWeaponManagerComponent.Cast(man.FindComponent(BaseWeaponManagerComponent));
			if (!weapons || !weapons.GetCurrentWeapon() || !weapons.GetCurrentWeapon().GetCurrentMuzzle())
				continue;

			BaseMuzzleComponent muzzle = weapons.GetCurrentWeapon().GetCurrentMuzzle();
			int rounds = muzzle.GetAmmoCount();
			bool isSame = m_mMuzzles.Get(man) == muzzle;
			int gone = m_mRounds.Get(man) - rounds;
			m_mMuzzles.Set(man, muzzle);
			m_mRounds.Set(man, rounds);
			if (!isSame || gone <= 0 || !m_Intruders)
				continue;

			if (m_mShots.Get(man) == 0)
				AiTestbed.Log(string.Format("FIRST trial=%1 side=%2 id=%3", m_iTrial, side, m_mIds.Get(man)));

			m_mShots.Set(man, m_mShots.Get(man) + gone);
		}
	}

	//--------------------------------------------------------------------------
	protected void Tick()
	{
		if (!m_Guards)
			return;

		array<IEntity> guards = {};
		array<IEntity> intruders = {};
		GetMen(m_Guards, guards);
		GetMen(m_Intruders, intruders);
		Prepare(m_Guards, guards, m_bGuardsMortal);
		if (m_Intruders)
			Prepare(m_Intruders, intruders, m_bIntrudersMortal);

		CountShots(guards, "guard");
		CountShots(intruders, "intruder");
		foreach (IEntity guard : guards)
		{
			Sample("GUARD", guard, intruders);
		}

		foreach (IEntity intruder : intruders)
		{
			Sample("INTRUDER", intruder, guards);
		}

		string doing = "-";
		int clusters;
		SCR_AIGroupUtilityComponent utility = m_Guards.GetGroupUtilityComponent();
		if (utility)
		{
			if (utility.GetCurrentAction())
				doing = utility.GetCurrentAction().ClassName();

			if (utility.m_Perception)
				clusters = utility.m_Perception.m_aTargetClusters.Count();
		}

		AiTestbed.Log(string.Format("GUARDGROUP trial=%1 act=%2 wp=%3 clusters=%4", m_iTrial, doing, m_Guards.GetCurrentWaypoint() != null, clusters));
	}

	//--------------------------------------------------------------------------
	protected void Sample(string what, notnull IEntity man, notnull array<IEntity> enemies)
	{
		ChimeraCharacter character = ChimeraCharacter.Cast(man);
		AIControlComponent control = AIControlComponent.Cast(man.FindComponent(AIControlComponent));
		if (!character || !control || !control.GetControlAIAgent())
			return;

		vector pos = man.GetOrigin();
		float look = character.GetCharacterController().GetHeadAimingComponent().GetAimingDirectionWorld().ToYaw();
		string text = string.Format("%1 trial=%2 id=%3 x=%4 z=%5 look=%6 shots=%7 fit=%8", what, m_iTrial, m_mIds.Get(man), pos[0].ToString(-1, 1), pos[2].ToString(-1, 1), Math.Round(look), m_mShots.Get(man), Flag(TS_OpforUnit.IsFit(man)));

		SCR_AIUtilityComponent utility = SCR_AIUtilityComponent.Cast(control.GetControlAIAgent().FindComponent(SCR_AIUtilityComponent));
		if (utility)
		{
			string doing = "-";
			if (utility.GetCurrentAction())
				doing = utility.GetCurrentAction().ClassName();

			text += string.Format(" act=%1 tgt=%2 role=%3", doing, Flag(utility.m_CombatComponent && utility.m_CombatComponent.GetCurrentTarget() != null), TS_FixFlank.RoleOf(utility));
			BaseTarget last;
			if (utility.m_CombatComponent)
				last = utility.m_CombatComponent.GetLastSeenEnemy();

			if (last)
				text += string.Format(" seen=%1", last.GetTimeSinceSeen().ToString(-1, 1));
		}

		BaseWeaponManagerComponent weapons = BaseWeaponManagerComponent.Cast(man.FindComponent(BaseWeaponManagerComponent));
		if (weapons && weapons.GetCurrentWeapon())
			text += string.Format(" rounds=%1 wpn=%2 man=%3", m_mRounds.Get(man), Short(weapons.GetCurrentWeapon().GetOwner()), Short(man));

		IEntity closest;
		float near = 999;
		foreach (IEntity enemy : enemies)
		{
			float distance = vector.DistanceXZ(enemy.GetOrigin(), pos);
			if (distance >= near || !TS_OpforUnit.IsFit(enemy))
				continue;

			near = distance;
			closest = enemy;
		}

		if (closest)
		{
			float off = (closest.GetOrigin() - pos).ToYaw() - look;
			while (off > 180)
			{
				off -= 360;
			}

			while (off < -180)
			{
				off += 360;
			}

			bool known = utility && utility.m_CombatComponent && utility.m_CombatComponent.IsEnemyKnown(closest);
			text += string.Format(" near=%1 off=%2 los=%3 known=%4", near.ToString(-1, 1), Math.Round(Math.AbsFloat(off)), Flag(IsClear(man, closest)), Flag(known));
		}

		AiTestbed.Log(text);
	}

	//--------------------------------------------------------------------------
	//! The prefab's file name
	protected static string Short(IEntity entity)
	{
		if (!entity || !entity.GetPrefabData())
			return "-";

		return FilePath.StripExtension(FilePath.StripPath(entity.GetPrefabData().GetPrefabName()));
	}

	//--------------------------------------------------------------------------
	//! From eye to eye, past both men
	protected bool IsClear(notnull IEntity from, notnull IEntity to)
	{
		array<IEntity> both = {from, to};
		TraceParam trace = new TraceParam();
		trace.Start = ChimeraCharacter.Cast(from).EyePosition();
		trace.End = ChimeraCharacter.Cast(to).EyePosition();
		trace.Flags = TraceFlags.WORLD | TraceFlags.ENTS;
		trace.ExcludeArray = both;
		trace.LayerMask = EPhysicsLayerDefs.Projectile;
		return GetGame().GetWorld().TraceMove(trace, null) >= 1;
	}

	//--------------------------------------------------------------------------
	protected static int Flag(bool on)
	{
		if (on)
			return 1;

		return 0;
	}
}
