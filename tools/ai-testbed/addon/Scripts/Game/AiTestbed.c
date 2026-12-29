//------------------------------------------------------------------------------
// AI testbed. Runs on a local server without players: opens Opfor PL by itself,
// takes commands from $profile:cmds.txt and writes what every soldier is doing
// to the log, so testbed.py can check a scenario. See ../../../README.md.
// Never publish this addon and never put it on a real server.
//
// Every line starts with [TB]:
//   LINK <url>                    the PL link, once
//   REPORT <gid> <re> <kind> <json>   what the game tells the website
//   CMD <line>                    a command was carried out
//   HEARD <text>                  a message from the PL as the mod keeps it
//   TOLD <player> ...             what a made-up player's machine would get
//   MAN k=v ...                   one soldier, every SAMPLE_SEC
//   GROUP k=v ...                 one group, every SAMPLE_SEC
//   DOWN g= id= role=             a command killed this man or knocked him out
//   COUNT n                       living AI soldiers on foot on the whole map
//------------------------------------------------------------------------------
modded class TS_OpforComponent
{
	TS_OpforRegistry Testbed_GetRegistry()
	{
		return m_Registry;
	}

	//! Past the website, which would not even send an order to a group that takes none
	void Testbed_Order(int gid, string kind, int x, int z)
	{
		TS_OpforInboxItem order = new TS_OpforInboxItem();
		order.seq = 900000 + gid;
		order.gid = gid;
		order.kind = kind;
		order.x = x;
		order.z = z;
		order.r = 50;
		order.roe = "red";
		HandleOrder(order);
	}

	//! The two characters say where a line break and a tab go: the command file has neither
	void Testbed_Message(int player, string text)
	{
		text.Replace("^n", "\n");
		text.Replace("^t", "\t");
		HandleMessage_S(player, text);
	}

	override protected void HandleOrder(notnull TS_OpforInboxItem order)
	{
		super.HandleOrder(order);
		if (order.kind != "msg")
			return;

		array<ref TS_OpforMessage> messages = m_Messages.GetAll();
		AiTestbed.Log("HEARD " + messages[messages.Count() - 1].m_sText);
	}

	override protected void GetPlayers(notnull array<int> players)
	{
		super.GetPlayers(players);
		players.InsertAll(TS_PlayerRoleHelper.s_aTestbedPlayers);
	}

	override protected TS_OpforRelayComponent FindRelay(int playerId)
	{
		if (TS_PlayerRoleHelper.s_aTestbedPlayers.Contains(playerId))
			return TS_OpforRelayComponent.Testbed_Get(playerId);

		return super.FindRelay(playerId);
	}

	override void QueueOut(string kind, int gid, int re, string data)
	{
		super.QueueOut(kind, gid, re, data);
		AiTestbed.Log(string.Format("REPORT %1 %2 %3 %4", gid, re, kind, data));
	}
}

//------------------------------------------------------------------------------
//! Made-up players: even numbers are admins
modded class TS_PlayerRoleHelper
{
	static ref array<int> s_aTestbedPlayers = {};

	static override bool IsPlayerAdmin(int playerId)
	{
		if (s_aTestbedPlayers.Contains(playerId))
			return playerId % 2 == 0;

		return super.IsPlayerAdmin(playerId);
	}
}

//------------------------------------------------------------------------------
//! Each of them has a real PlayerController with nobody behind it. What would go to his machine
//! goes to the log.
modded class TS_OpforRelayComponent
{
	protected static ref map<int, TS_OpforRelayComponent> s_mTestbed = new map<int, TS_OpforRelayComponent>();
	protected int m_iTestbedPlayer;

	static TS_OpforRelayComponent Testbed_Get(int player)
	{
		return s_mTestbed.Get(player);
	}

	static bool Testbed_Join(int player)
	{
		IEntity controller = GetGame().SpawnEntityPrefab(Resource.Load("{6E2BB64764E3BE9B}Prefabs/Characters/Core/DefaultPlayerController.et"));
		if (!controller)
			return false;

		TS_OpforRelayComponent relay = TS_OpforRelayComponent.Cast(controller.FindComponent(TS_OpforRelayComponent));
		if (!relay)
			return false;

		relay.m_iTestbedPlayer = player;
		s_mTestbed.Set(player, relay);
		TS_PlayerRoleHelper.s_aTestbedPlayers.Insert(player);
		return true;
	}

	override protected void DeliverMessage_S(notnull TS_OpforMessage message, bool isNews)
	{
		AiTestbed.Log(string.Format("TOLD %1 message pl=%2 hint=%3 %4", m_iTestbedPlayer, message.m_bFromPl, isNews, message.m_sText));
	}

	override void DeliverFeedback_S(string text, string link)
	{
		AiTestbed.Log(string.Format("TOLD %1 feedback %2", m_iTestbedPlayer, text));
	}

	override void AnnouncePl_S()
	{
		AiTestbed.Log(string.Format("TOLD %1 announce", m_iTestbedPlayer));
	}

	override void TellGameMaster_S(bool isOn, int version, bool plOnline, notnull array<RplId> excluded)
	{
		int before = m_iToldVersion;
		super.TellGameMaster_S(isOn, version, plOnline, excluded);
		if (m_iToldVersion != before)
			AiTestbed.Log(string.Format("TOLD %1 mode on=%2 online=%3", m_iTestbedPlayer, isOn, plOnline));
	}
}

//------------------------------------------------------------------------------
modded class TS_OpforZones
{
	static ref array<vector> s_aTestbedPlayers = {};

	override protected void GetObservers(notnull array<vector> observers)
	{
		super.GetObservers(observers);
		foreach (vector player : s_aTestbedPlayers)
		{
			observers.Insert(player);
		}
	}
}

//------------------------------------------------------------------------------
modded class TS_OpforOrders
{
	static bool s_bTestbedNoGuns;

	override protected void ManGuns(notnull TS_OpforUnit unit, notnull TS_OpforTask task, int now)
	{
		if (!s_bTestbedNoGuns)
			super.ManGuns(unit, task, now);
	}
}

//------------------------------------------------------------------------------
modded class TS_AiArtilleryComponent
{
	void Testbed_Setup(int rounds, int cooldownSec, int warnSec)
	{
		s_Instance = this;
		m_bEnabled = true;
		m_bActive = true;
		m_iRoundsAvailable = rounds;
		m_iRoundsRemaining = rounds;
		m_iCooldownMin = cooldownSec;
		m_iCooldownMax = cooldownSec;
		m_iNextStrikeTime = 0;
		m_bWarningSmoke = warnSec > 0;
		m_fWarningDelay = warnSec;
		m_fMinImpactOffset = 5;
		m_fMaxImpactOffset = 15;
	}
}

//------------------------------------------------------------------------------
modded class TS_OpforPosts
{
	override protected void FindOthers()
	{
		super.FindOthers();
		foreach (vector player : TS_OpforZones.s_aTestbedPlayers)
		{
			m_aOthers.Insert(player);
		}
	}

	//! What the list would find around a place, whoever it belongs to
	void Testbed_Survey(vector pos, float radius)
	{
		int t = System.GetTickCount();
		GetGame().GetWorld().QueryEntitiesBySphere(pos, radius, Take);
		AiTestbed.Log(string.Format("SURVEY %1 %2 r=%3: %4 ms, %5 prefabs, %6 forts, %7 guns, %8 pieces", pos[0], pos[2], radius, System.GetTickCount() - t, m_mKinds.Count(), m_aForts.Count(), m_aGuns.Count(), m_aPieces.Count()));
		foreach (TS_OpforPost post : m_aForts)
		{
			AiTestbed.Log(string.Format("SF %1 %2 %3 %4 %5", post.m_iFort, Math.Round(post.m_vPos[0]), Math.Round(post.m_vPos[2]), post.m_iBearing, GetPrefab(post.m_Root)));
		}

		foreach (TS_OpforPost gun : m_aGuns)
		{
			AiTestbed.Log(string.Format("SG %1 %2 %3 %4 %5", gun.m_iGun, Math.Round(gun.m_vPos[0]), Math.Round(gun.m_vPos[2]), gun.m_iBearing, GetPrefab(gun.m_Root)));
		}

		foreach (TS_OpforPost piece : m_aPieces)
		{
			AiTestbed.Log(string.Format("SP %1 %2 %3 %4", piece.m_iFort, Math.Round(piece.m_vPos[0]), Math.Round(piece.m_vPos[2]), GetPrefab(piece.m_Root)));
		}
	}
}

//------------------------------------------------------------------------------
modded class SCR_BaseGameMode
{
	override event void OnWorldPostProcess(World world)
	{
		super.OnWorldPostProcess(world);
		if (GetGame().InPlayMode())
			GetGame().GetCallqueue().CallLater(AiTestbed.Start, 3000, false);
	}
}

//------------------------------------------------------------------------------
class AiTestbed
{
	protected static const int OPEN_AFTER_SEC = 10;
	protected static const int SAMPLE_SEC = 3;
	protected static const float FRIEND_M = 20;
	protected static const string COMMANDS = "$profile:cmds.txt";
	protected static const ResourceName US_SQUAD = "{DDF3799FA1387848}Prefabs/Groups/BLUFOR/Group_US_RifleSquad.et";
	protected static const ResourceName US_CAR = "{27E2E58E734A80EC}Prefabs/Vehicles/Wheeled/M998/M1025_MERDC.et";
	protected static const ResourceName SHELL = "{8AEB3E3846780747}Prefabs/Weapons/Ammo/Ammo_Shell_81mm_HE_M821_EffectModule.et";
	protected static const ResourceName TRIPOD = "{723870DBB19D30B0}Prefabs/Weapons/Tripods/Tripod_6T5_PKM.et";
	protected static const ResourceName GUN_NSV = "{29F0CC704A582154}Prefabs/Weapons/Tripods/6T7/Tripod_6T7_NSV.et";
	protected static const ResourceName GUN_M2 = "{73530808E4B455BA}Prefabs/Weapons/Tripods/Tripod_M3_M2HB.et";
	protected static const ResourceName MORTAR = "{D1FFE458E8AC4BDB}Prefabs/Weapons/Mortars/2B14/Mortar_2B14.et";
	protected static const ResourceName SANDBAG = "{A3A7C365E845B1B6}PrefabsEditable/Auto/Props/Military/Sandbags/E_Sandbag_01_long_high_burlap.et";
	protected static const ResourceName WP_SEARCH = "{B3E7B8DC2BAB8ACC}Prefabs/AI/Waypoints/AIWaypoint_SearchAndDestroy.et";
	protected static const ResourceName EMPTY_GROUP = "{000CD338713F2B5A}Prefabs/AI/Groups/Group_Base.et";
	protected static const vector FAR_AWAY = "4900 0 11900";     // on land, 5 km from the test area

	protected static ref AiTestbed s_Instance;

	protected int m_iTick;
	protected bool m_bOpened;
	protected int m_iDone;                                      // command lines carried out
	protected ref array<SCR_AIGroup> m_aUs = {};
	protected ref array<IEntity> m_aGuns = {};
	protected ref map<int, IEntity> m_mLeft = new map<int, IEntity>();    // vehicle a group was told to leave
	protected ref map<IEntity, vector> m_mLastPos = new map<IEntity, vector>();
	protected ref map<IEntity, int> m_mIds = new map<IEntity, int>();     // a man keeps his number when he changes his squad

	//--------------------------------------------------------------------------
	static void Start()
	{
		if (s_Instance || !Replication.IsServer())
			return;

		s_Instance = new AiTestbed();
		SCR_ExplosionAmmoEffect.GetOnExplosionAmmoEffect().Insert(s_Instance.OnShellExplosion);
		GetGame().GetCallqueue().CallLater(s_Instance.Tick, 1000, true);
	}

	//--------------------------------------------------------------------------
	protected void OnShellExplosion(IEntity hitEntity, inout vector outMat[3], IEntity damageSource, notnull Instigator instigator, string colliderName, float speed)
	{
		if (!damageSource || !damageSource.GetPrefabData())
			return;

		string name = damageSource.GetPrefabData().GetPrefabName();
		if (name.Contains("Shell_") || name.Contains("Mortar"))
			Log(string.Format("EXPLOSION %1 %2", Math.Round(outMat[0][0]), Math.Round(outMat[0][2])));
	}

	//--------------------------------------------------------------------------
	static void Log(string text)
	{
		Print("[TB] " + text, LogLevel.NORMAL);
	}

	//--------------------------------------------------------------------------
	protected void Tick()
	{
		m_iTick++;
		if (!m_bOpened)
		{
			if (m_iTick < OPEN_AFTER_SEC)
				return;

			string link = TS_OpforComponent.s_Instance.Open_S();
			if (link.IsEmpty())
				return;     // TS Replay has no session yet

			m_bOpened = true;
			Log("LINK " + link);
			return;
		}

		ReadCommands();
		if (m_iTick % SAMPLE_SEC == 0)
			Sample();
	}

	//==========================================================================
	// Commands
	//==========================================================================
	protected void ReadCommands()
	{
		FileHandle file = FileIO.OpenFile(COMMANDS, FileMode.READ);
		if (!file)
			return;

		array<string> lines = {};
		string line;
		while (file.ReadLine(line) >= 0)
		{
			lines.Insert(line);
		}

		file.Close();
		for (int i = m_iDone; i < lines.Count(); i++)
		{
			Run(lines[i]);
		}

		m_iDone = lines.Count();
	}

	//--------------------------------------------------------------------------
	protected void Run(string line)
	{
		array<string> w = {};
		line.Split(" ", w, true);
		if (w.IsEmpty())
			return;

		// Missing numbers count as 0
		while (w.Count() < 5)
		{
			w.Insert("0");
		}

		float x = w[1].ToFloat();
		float z = w[2].ToFloat();
		TS_OpforUnit unit = FindUnit(w[1].ToInt());
		switch (w[0])
		{
			case "us":       SpawnUs(x, z, w[3].ToFloat(), w[4].ToFloat()); break;
			case "killus":   KillUs(); break;
			case "hideus":   HideUs(); break;
			case "car":      SpawnCar(x, z); break;
			case "shell":    DropShell(x, z); break;
			case "player":   TS_OpforZones.s_aTestbedPlayers.Insert(Vector(x, 0, z)); break;
			case "noplayer": TS_OpforZones.s_aTestbedPlayers.Clear(); break;
			case "close":    TS_OpforComponent.s_Instance.Close_S(); break;
			case "open":     Log("LINK " + TS_OpforComponent.s_Instance.Open_S()); break;
			case "kill":     KillUnit(unit, w[2]); break;
			case "thin":     ThinOut(unit, w[2].ToInt(), w[3] == "leader"); break;
			case "count":    CountMen(); break;
			case "pin":      Pin(unit); break;
			case "split":    SplitOff(unit); break;
			case "knock":    KnockOut(unit); break;
			case "revive":   Revive(unit); break;
			case "remove":   RemoveMen(unit, w[2].ToInt()); break;
			case "take":     TakeAway(unit, w[2].ToFloat(), w[3].ToFloat()); break;
			case "tripod":   GiveTripod(unit); break;
			case "bail":     GetOut(unit); break;
			case "board":    GetIn(unit); break;
			case "put":      Put(w[1], w[2].ToFloat(), w[3].ToFloat(), w[4].ToFloat()); break;
			case "wreck":    Wreck(x, z); break;
			case "survey":   Survey(x, z, w[3].ToFloat()); break;
			case "noguns":   TS_OpforOrders.s_bTestbedNoGuns = true; break;
			case "exclude":  SetExcluded(unit, true); break;
			case "wake":     Wake(unit); break;
			case "order":    TS_OpforComponent.s_Instance.Testbed_Order(w[1].ToInt(), w[2], w[3].ToInt(), w[4].ToInt()); break;
			case "join":     if (!TS_OpforRelayComponent.Testbed_Join(w[1].ToInt())) Log("no PlayerController"); break;
			case "msg":      TS_OpforComponent.s_Instance.Testbed_Message(w[1].ToInt(), line.Substring(5 + w[1].Length(), line.Length() - 5 - w[1].Length())); break;
			case "artysetup":  ArtySetup(w[1].ToInt(), w[2].ToInt(), w[3].ToInt()); break;
			case "artyactive": ArtyActive(w[1].ToInt() != 0); break;
			case "artyheld":   ArtyHeld(); break;
			default:         Log("unknown command: " + line); return;
		}

		Log("CMD " + line);
	}

	//--------------------------------------------------------------------------
	protected void ArtySetup(int rounds, int cooldownSec, int warnSec)
	{
		BaseGameMode mode = GetGame().GetGameMode();
		if (!mode)
			return;

		TS_AiArtilleryComponent arty = TS_AiArtilleryComponent.Cast(mode.FindComponent(TS_AiArtilleryComponent));
		if (!arty)
		{
			Log("ARTY_MISSING");
			return;
		}

		arty.Testbed_Setup(rounds, cooldownSec, warnSec);
		Log(string.Format("ARTY_SETUP rounds=%1 cd=%2 warn=%3", rounds, cooldownSec, warnSec));
	}

	//--------------------------------------------------------------------------
	protected void ArtyActive(bool active)
	{
		TS_AiArtilleryComponent arty = TS_AiArtilleryComponent.GetInstance();
		if (arty)
			arty.SetActive(active);
	}

	//--------------------------------------------------------------------------
	protected void ArtyHeld()
	{
		TS_AiArtilleryComponent arty = TS_AiArtilleryComponent.GetInstance();
		int held;
		if (arty && arty.TS_Opfor_IsHeld())
			held = 1;

		Log(string.Format("ARTY_HELD %1", held));
	}

	//--------------------------------------------------------------------------
	protected TS_OpforUnit FindUnit(int gid)
	{
		TS_OpforRegistry registry = TS_OpforComponent.s_Instance.Testbed_GetRegistry();
		if (!registry || gid <= 0)
			return null;

		return registry.FindUnit(gid);
	}

	//--------------------------------------------------------------------------
	//! A US rifle squad (9 men) that searches the second point
	protected void SpawnUs(float x, float z, float toX, float toZ)
	{
		SCR_AIGroup group = SCR_AIGroup.Cast(Spawn(US_SQUAD, x, z, 0.3));
		AIWaypoint waypoint = AIWaypoint.Cast(Spawn(WP_SEARCH, toX, toZ, 0));
		if (!group || !waypoint)
			return;

		group.AddWaypoint(waypoint);
		m_aUs.Insert(group);
	}

	//--------------------------------------------------------------------------
	protected void SpawnCar(float x, float z)
	{
		IEntity car = Spawn(US_CAR, x, z, 0.5);
		if (!car)
			return;

		SCR_BaseCompartmentManagerComponent seats = SCR_BaseCompartmentManagerComponent.Cast(car.FindComponent(SCR_BaseCompartmentManagerComponent));
		array<ECompartmentType> types = {ECompartmentType.PILOT};
		seats.SpawnDefaultOccupants(types);
	}

	//--------------------------------------------------------------------------
	protected void DropShell(float x, float z)
	{
		IEntity shell = Spawn(SHELL, x, z, 150);
		if (!shell)
			return;

		ProjectileMoveComponent move = ProjectileMoveComponent.Cast(shell.FindComponent(ProjectileMoveComponent));
		move.Launch("0 -1 0", vector.Zero, 1, shell, null, null, null, null);
	}

	//--------------------------------------------------------------------------
	protected IEntity Spawn(ResourceName prefab, float x, float z, float height)
	{
		EntitySpawnParams params = new EntitySpawnParams();
		params.TransformMode = ETransformMode.WORLD;
		Math3D.MatrixIdentity4(params.Transform);
		params.Transform[3] = Vector(x, GetGame().GetWorld().GetSurfaceY(x, z) + height, z);
		return GetGame().SpawnEntityPrefab(Resource.Load(prefab), GetGame().GetWorld(), params);
	}

	//--------------------------------------------------------------------------
	protected void GetUsMen(notnull array<IEntity> men)
	{
		foreach (SCR_AIGroup group : m_aUs)
		{
			if (!group)
				continue;

			array<AIAgent> agents = {};
			group.GetAgents(agents);
			foreach (AIAgent agent : agents)
			{
				if (agent && agent.GetControlledEntity())
					men.Insert(agent.GetControlledEntity());
			}
		}
	}

	//--------------------------------------------------------------------------
	protected void KillUs()
	{
		array<IEntity> men = {};
		GetUsMen(men);
		foreach (IEntity man : men)
		{
			Kill(man);
		}
	}

	//--------------------------------------------------------------------------
	//! Something a mission maker could have placed by hand, facing yaw
	protected void Put(string what, float x, float z, float yaw)
	{
		ResourceName prefab;
		switch (what)
		{
			case "nsv":     prefab = GUN_NSV; break;
			case "m2":      prefab = GUN_M2; break;
			case "mortar":  prefab = MORTAR; break;
			case "sandbag": prefab = SANDBAG; break;
			default:        return;
		}

		IEntity thing = Spawn(prefab, x, z, 0);
		if (thing)
			thing.SetYawPitchRoll(Vector(yaw, 0, 0));
	}

	//--------------------------------------------------------------------------
	//! Every gun within 5 m of the place is gone for good
	protected void Wreck(float x, float z)
	{
		m_aGuns.Clear();
		vector pos = Vector(x, GetGame().GetWorld().GetSurfaceY(x, z), z);
		GetGame().GetWorld().QueryEntitiesBySphere(pos, 5, TakeGun);
		foreach (IEntity gun : m_aGuns)
		{
			SCR_EntityHelper.DeleteEntityAndChildren(gun);
		}

		Log(string.Format("WRECKED %1", m_aGuns.Count()));
	}

	//--------------------------------------------------------------------------
	protected bool TakeGun(IEntity entity)
	{
		if (Turret.Cast(entity))
			m_aGuns.Insert(entity);

		return true;
	}

	//--------------------------------------------------------------------------
	protected void Survey(float x, float z, float radius)
	{
		TS_OpforPosts posts = new TS_OpforPosts();
		posts.Testbed_Survey(Vector(x, GetGame().GetWorld().GetSurfaceY(x, z), z), radius);
	}

	//--------------------------------------------------------------------------
	//! Alive, but nobody will ever see them again
	protected void HideUs()
	{
		array<IEntity> men = {};
		GetUsMen(men);
		PutDown(men, FAR_AWAY);
	}

	//--------------------------------------------------------------------------
	//! A whole squad to another place, alive
	protected void TakeAway(TS_OpforUnit unit, float x, float z)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		PutDown(men, Vector(x, 0, z));
	}

	//--------------------------------------------------------------------------
	protected void PutDown(notnull array<IEntity> men, vector place)
	{
		foreach (int i, IEntity man : men)
		{
			vector pos = place;
			pos[0] = pos[0] + i * 3;
			pos[1] = GetGame().GetWorld().GetSurfaceY(pos[0], pos[2]) + 0.2;
			vector transform[4];
			Math3D.MatrixIdentity4(transform);
			transform[3] = pos;
			BaseGameEntity.Cast(man).Teleport(transform);
		}
	}

	//--------------------------------------------------------------------------
	//! who: "leader", "gunner" (whoever sits at a gun) or anything else for all
	protected void KillUnit(TS_OpforUnit unit, string who)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		if (who == "leader")
		{
			IEntity leader = unit.GetSpeaker(men);
			if (leader)
				Kill(leader);

			return;
		}

		foreach (IEntity man : men)
		{
			if (who != "gunner" || CompartmentAccessComponent.GetVehicleIn(man))
				Kill(man);
		}
	}

	//--------------------------------------------------------------------------
	//! Kills men until so many are left, the leader first or last
	protected void ThinOut(TS_OpforUnit unit, int left, bool leaderFirst)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		IEntity leader = unit.GetSpeaker(men);
		men.RemoveItemOrdered(leader);
		if (leaderFirst)
			men.InsertAt(leader, 0);
		else
			men.Insert(leader);

		for (int i = 0; i < men.Count() - left; i++)
		{
			NoteDown(unit, men[i]);
			Kill(men[i]);
		}
	}

	//--------------------------------------------------------------------------
	//! Nobody of them can take a step any more
	protected void Pin(TS_OpforUnit unit)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		foreach (IEntity man : men)
		{
			ChimeraCharacter.Cast(man).GetCharacterController().SetDisableMovementControls(true);
		}
	}

	//--------------------------------------------------------------------------
	//! The game leaves the crews of vehicles where they are when a zone is emptied
	protected void CountMen()
	{
		array<AIAgent> agents = {};
		GetGame().GetAIWorld().GetAIAgents(agents);
		int count;
		foreach (AIAgent agent : agents)
		{
			if (agent && !AIGroup.Cast(agent) && TS_OpforUnit.IsFit(agent.GetControlledEntity()) && !TS_OpforUnit.FindVehicle(agent.GetControlledEntity()))
				count++;
		}

		Log(string.Format("COUNT %1", count));
	}

	//--------------------------------------------------------------------------
	//! One man, not the leader, gets a group of his own, as the toolkit does with the passengers of a QRF
	protected void SplitOff(TS_OpforUnit unit)
	{
		if (!unit || !unit.m_Group)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		men.RemoveItem(unit.GetSpeaker(men));
		if (men.IsEmpty())
			return;

		SCR_AIGroup.IgnoreSpawning(true);
		SCR_AIGroup group = SCR_AIGroup.Cast(Spawn(EMPTY_GROUP, men[0].GetOrigin()[0], men[0].GetOrigin()[2], 0));
		AIAgent agent = AIControlComponent.Cast(men[0].FindComponent(AIControlComponent)).GetControlAIAgent();
		unit.m_Group.RemoveAgent(agent);
		group.AddAgent(agent);
	}

	//--------------------------------------------------------------------------
	//! Knocks out one man, not the leader
	protected void KnockOut(TS_OpforUnit unit)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		men.RemoveItem(unit.GetSpeaker(men));
		if (men.IsEmpty())
			return;

		NoteDown(unit, men[0]);
		SCR_CharacterDamageManagerComponent damage = SCR_CharacterDamageManagerComponent.Cast(men[0].FindComponent(SCR_CharacterDamageManagerComponent));
		damage.ForceUnconsciousness();
	}

	//--------------------------------------------------------------------------
	//! Everybody who is unconscious gets up again
	protected void Revive(TS_OpforUnit unit)
	{
		if (!unit || !unit.m_Group)
			return;

		array<AIAgent> agents = {};
		unit.m_Group.GetAgents(agents);
		foreach (AIAgent agent : agents)
		{
			if (!TS_OpforUnit.IsUnconscious(agent.GetControlledEntity()))
				continue;

			SCR_CharacterDamageManagerComponent damage = SCR_CharacterDamageManagerComponent.Cast(agent.GetControlledEntity().FindComponent(SCR_CharacterDamageManagerComponent));
			damage.FullHeal();
		}
	}

	//--------------------------------------------------------------------------
	protected void NoteDown(notnull TS_OpforUnit unit, notnull IEntity man)
	{
		Log(string.Format("DOWN g=%1 id=%2 role=%3", unit.m_iGid, GetId(man), TS_OpforUnit.GetRoleName(man)));
	}

	//--------------------------------------------------------------------------
	protected int GetId(notnull IEntity man)
	{
		if (!m_mIds.Contains(man))
			m_mIds.Set(man, m_mIds.Count() + 1);

		return m_mIds.Get(man);
	}

	//--------------------------------------------------------------------------
	//! Deletes that many of its men alive, as a Game Master does. The leader goes last, without him
	//! the squad would be silent for a while.
	protected void RemoveMen(TS_OpforUnit unit, int count)
	{
		if (!unit)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		IEntity leader = unit.GetSpeaker(men);
		foreach (IEntity man : men)
		{
			if (man == leader || count <= 0)
				continue;

			SCR_EntityHelper.DeleteEntityAndChildren(man);
			count--;
		}

		if (leader && count > 0)
			SCR_EntityHelper.DeleteEntityAndChildren(leader);
	}

	//--------------------------------------------------------------------------
	protected void Kill(notnull IEntity man)
	{
		SCR_CharacterDamageManagerComponent damage = SCR_CharacterDamageManagerComponent.Cast(man.FindComponent(SCR_CharacterDamageManagerComponent));
		if (damage)
			damage.Kill(Instigator.CreateInstigator(null));
	}

	//--------------------------------------------------------------------------
	//! What the game does with a crew whose vehicle got stuck (SCR_AIProcessFailedMovementResult)
	protected void GetOut(TS_OpforUnit unit)
	{
		if (!unit || !unit.m_Group)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		IEntity vehicle = TS_OpforUnit.FindRide(men);
		if (!vehicle)
			return;

		m_mLeft.Set(unit.m_iGid, vehicle);
		SCR_AIGroupUtilityComponent utility = unit.m_Group.GetGroupUtilityComponent();
		utility.AddAction(new SCR_AIGetOutActivity(utility, null, vehicle, priority: SCR_AIActionBase.PRIORITY_BEHAVIOR_GET_OUT_VEHICLE_HIGH_PRIORITY, priorityLevel: SCR_AIActionBase.PRIORITY_LEVEL_PLAYER));
	}

	//--------------------------------------------------------------------------
	//! Back into the vehicle they were told to leave
	protected void GetIn(TS_OpforUnit unit)
	{
		if (!unit || !unit.m_Group || !m_mLeft.Get(unit.m_iGid))
			return;

		SCR_AIGroupUtilityComponent utility = unit.m_Group.GetGroupUtilityComponent();
		utility.AddAction(new SCR_AIGetInActivity(utility, null, m_mLeft.Get(unit.m_iGid), role: ECompartmentType.PILOT, priorityLevel: SCR_AIActionBase.PRIORITY_LEVEL_PLAYER));
	}

	//--------------------------------------------------------------------------
	//! A machine gun 6 m from the leader, made known to the group as a mission's nest would
	protected void GiveTripod(TS_OpforUnit unit)
	{
		if (!unit || !unit.m_Group)
			return;

		array<IEntity> men = {};
		unit.GetFitMen(men);
		IEntity leader = unit.GetSpeaker(men);
		if (!leader)
			return;

		IEntity gun = Spawn(TRIPOD, leader.GetOrigin()[0] + 6, leader.GetOrigin()[2], 0);
		unit.m_Group.GetGroupUtilityComponent().AddUsableVehicle(SCR_AIVehicleUsageComponent.Cast(gun.FindComponent(SCR_AIVehicleUsageComponent)));
	}

	//--------------------------------------------------------------------------
	protected void SetExcluded(TS_OpforUnit unit, bool excluded)
	{
		if (unit && unit.m_Group)
			TS_OpforComponent.s_Instance.SetExcluded_S(unit.m_Group, excluded);
	}

	//--------------------------------------------------------------------------
	//! Garrison soldiers sleep without players nearby and then see nothing
	protected void Wake(TS_OpforUnit unit)
	{
		if (!unit)
			return;

		foreach (IEntity man : unit.m_aMen)
		{
			if (man)
				TS_AIWakeHelper.KeepAwake(AIControlComponent.Cast(man.FindComponent(AIControlComponent)).GetControlAIAgent());
		}
	}

	//==========================================================================
	// What everybody is doing
	//==========================================================================
	protected void Sample()
	{
		TS_OpforRegistry registry = TS_OpforComponent.s_Instance.Testbed_GetRegistry();
		if (!registry)
			return;

		foreach (TS_OpforUnit unit : registry.GetUnits())
		{
			if (!unit.m_bGarrison && unit.m_Group)
				SampleGroup(unit.m_iGid, unit.m_Group, unit);
		}

		// The US squads get negative numbers: -1, -2, ...
		foreach (int i, SCR_AIGroup group : m_aUs)
		{
			if (group)
				SampleGroup(-1 - i, group, null);
		}
	}

	//--------------------------------------------------------------------------
	protected void SampleGroup(int gid, notnull SCR_AIGroup group, TS_OpforUnit unit)
	{
		array<AIAgent> agents = {};
		group.GetAgents(agents);
		foreach (int i, AIAgent agent : agents)
		{
			if (agent && agent.GetControlledEntity())
				SampleMan(gid, i, agent, group, unit);
		}

		string task = "-";
		int phase, left, leg, lap;
		if (unit && unit.m_Task)
		{
			task = unit.m_Task.m_sKind;
			phase = unit.m_Task.m_ePhase;
			left = Math.Round(vector.DistanceXZ(group.GetCenterOfMass(), unit.m_Task.m_vTarget));
			leg = unit.m_Task.m_iLeg + 1;
			lap = unit.m_Task.m_iLap;
		}

		string waypoint = "-";
		if (group.GetCurrentWaypoint())
			waypoint = group.GetCurrentWaypoint().ClassName();

		string doing = "-";
		string mode = "-";
		SCR_AIGroupUtilityComponent utility = group.GetGroupUtilityComponent();
		if (utility)
		{
			mode = typename.EnumToString(EAIGroupCombatMode, utility.GetCombatModeActual());
			if (utility.GetCurrentAction())
				doing = utility.GetCurrentAction().ClassName();
		}

		Log(string.Format("GROUP g=%1 men=%2 task=%3 phase=%4 left=%5 mode=%6 wp=%7 act=%8", gid, agents.Count(), task, phase, left, mode, waypoint, doing) + string.Format(" leg=%1 lap=%2", leg, lap));
	}

	//--------------------------------------------------------------------------
	protected void SampleMan(int gid, int index, notnull AIAgent agent, notnull SCR_AIGroup group, TS_OpforUnit unit)
	{
		IEntity man = agent.GetControlledEntity();
		vector pos = man.GetOrigin();
		vector last = pos;
		m_mLastPos.Find(man, last);
		m_mLastPos.Set(man, pos);
		float speed = vector.DistanceXZ(pos, last) / SAMPLE_SEC;
		string text = string.Format("MAN g=%1 i=%2 x=%3 z=%4 speed=%5", gid, index, Math.Round(pos[0]), Math.Round(pos[2]), speed.ToString(3, 1));

		text += string.Format(" id=%1", GetId(man));
		SCR_ChimeraCharacter character = SCR_ChimeraCharacter.Cast(man);
		if (character && character.GetCharacterController())
		{
			CharacterControllerComponent controller = character.GetCharacterController();
			text += string.Format(" sprint=%1 stamina=%2 fit=%3", Flag(controller.IsSprinting()), Math.Round(controller.GetStaminaComponent().GetStamina() * 100), Flag(TS_OpforUnit.IsFit(man)));
			CompartmentAccessComponent seat = character.GetCompartmentAccessComponent();
			bool onGun = seat && TurretCompartmentSlot.Cast(seat.GetCompartment()) != null;
			text += string.Format(" gun=%1 look=%2", Flag(onGun), Math.Round(controller.GetHeadAimingComponent().GetAimingDirectionWorld().ToYaw()));
		}

		SCR_AIUtilityComponent utility = SCR_AIUtilityComponent.Cast(agent.FindComponent(SCR_AIUtilityComponent));
		if (!utility)
		{
			Log(text);
			return;
		}

		string doing = "-";
		if (utility.GetCurrentAction())
			doing = utility.GetCurrentAction().ClassName();

		// role: 0 none, 1 bounds forward, 2 covers (TS AI fire and maneuver)
		int role = TS_FixFlank.RoleOf(utility);
		text += string.Format(" act=%1 role=%2 cover=%3", doing, role, Flag(utility.m_CombatMoveState && utility.m_CombatMoveState.IsInValidCover()));

		// area = 1: he fires at a place instead of a man, or would if he were allowed to
		SCR_AITargetClusterState contact;
		SCR_AISuppressGroupClusterBehavior fire = SCR_AISuppressGroupClusterBehavior.Cast(utility.GetCurrentAction());
		if (fire && fire.GetClusterState())
		{
			contact = fire.GetClusterState();
			text += string.Format(" area=1 rate=%1", fire.m_fFireRate.m_Value.ToString(3, 1));
		}

		if (!contact && role != TS_FixFlank.ROLE_NONE)
			contact = utility.m_TS_FFCluster;

		if (contact)
		{
			vector enemy = TS_FixFlank.AimPosition(contact, group.GetCenterOfMass());
			text += string.Format(" age=%1 alive=%2 dead=%3 toenemy=%4", Math.Round(contact.GetTimeSinceLastNewInformation()), contact.m_iCountAlive, contact.m_iCountDestroyed, Math.Round(vector.DistanceXZ(pos, enemy)));
			text += string.Format(" ceased=%1 held=%2 friends=%3", Flag(contact.m_bTS_FFCeaseFire), Flag(contact.m_bTS_StopHeld), CountFriends(group, enemy));
		}

		Log(text);
	}

	//--------------------------------------------------------------------------
	protected static int Flag(bool on)
	{
		if (on)
			return 1;

		return 0;
	}

	//--------------------------------------------------------------------------
	//! Men of other groups of his side next to the enemy
	protected int CountFriends(notnull SCR_AIGroup group, vector enemy)
	{
		array<AIAgent> agents = {};
		GetGame().GetAIWorld().GetAIAgents(agents);
		int count;
		foreach (AIAgent agent : agents)
		{
			if (!agent || !agent.GetControlledEntity() || agent.GetParentGroup() == group)
				continue;

			SCR_AIGroup other = SCR_AIGroup.Cast(agent.GetParentGroup());
			if (other && other.GetFaction() == group.GetFaction() && vector.DistanceXZ(agent.GetControlledEntity().GetOrigin(), enemy) < FRIEND_M)
				count++;
		}

		return count;
	}
}
