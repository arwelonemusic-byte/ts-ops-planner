//------------------------------------------------------------------------------
// The rules by which squads share a contact (TS_OpforContactNet, board #64),
// one after the other with made-up squads: a fight never shows all of them.
// Command "contactrules", one line per rule: RULE <ok|WRONG> <what> | <measured>
//------------------------------------------------------------------------------
class AiTestbedContacts
{
	protected ref TS_OpforRegistry m_Registry;
	protected ref TS_OpforContactNet m_Net;
	protected ref TS_OpforTuning m_Tuning = new TS_OpforTuning();
	protected ref array<IEntity> m_aEnemies = {};      // any entities will do, they only have to differ
	protected TS_OpforNetContact m_Stands;
	protected int m_iNow = 10000000;

	//--------------------------------------------------------------------------
	void Run(notnull TS_OpforRegistry real)
	{
		foreach (TS_OpforUnit unit : real.GetUnits())
		{
			array<IEntity> men = {};
			unit.GetFitMen(men);
			foreach (IEntity man : men)
			{
				m_aEnemies.Insert(man);
			}
		}

		if (m_aEnemies.Count() < 40)
		{
			AiTestbed.Log("RULE WRONG not enough entities to play the enemy");
			return;
		}

		Sharing();
		Counting();
		Nerves();
		Apart();
		Later();
		Vehicles();
		AiTestbed.Log("RULES done");
	}

	//--------------------------------------------------------------------------
	protected void Sharing()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		TS_OpforContact seenA = See(a, 1000, 1000, 0, 4);
		Check("the first one calls it out", Say(a, seenA, 1000, 1000, 20, 4), TS_EOpforSay.NEW, 1, 1000, 4);

		TS_OpforContact seenB = See(b, 1000, 1000, 3, 4);
		Check("one who sees the same man confirms, however far off he puts him", Say(b, seenB, 1000, 1240, 60, 4), TS_EOpforSay.CONFIRM, 1, 1000, 4);
		PassTime(60);
		Look(a);
		Look(b);
		Check("and then has nothing to add", Say(b, seenB, 1000, 1080, 60, 4), TS_EOpforSay.NOTHING);

		Move(a, seenA, 1300, 1000);
		Move(b, seenB, 1300, 1000);
		Check("they walk away: the one who reported them moves the marker", Say(a, seenA, 1300, 1000, 20, 4), TS_EOpforSay.UPDATE, 1, 1300, 4);
		PassTime(60);
		Look(a);
		Look(b);
		Check("a worse look doesn't move it", Say(b, seenB, 1420, 1000, 60, 4), TS_EOpforSay.NOTHING);
		Check("a better look does when the marker is really off", Say(b, seenB, 1360, 1000, 10, 4), TS_EOpforSay.UPDATE, 1, 1360, 4);
		PassTime(200);
		Look(b);
		Check("nothing changed for minutes: still there", Say(b, seenB, 1360, 1000, 10, 4), TS_EOpforSay.STILL, 1, 1360, 4);
	}

	//--------------------------------------------------------------------------
	protected void Counting()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		TS_OpforContact seenA = See(a, 1000, 1000, 0, 4);
		Say(a, seenA, 1000, 1000, 20, 4);
		TS_OpforContact seenB = See(b, 1000, 1000, 2, 8);
		Check("more of them from another side: the number changes, the place stays", Say(b, seenB, 1000, 1030, 60, 8), TS_EOpforSay.UPDATE, 1, 1000, 8);
		PassTime(60);
		Look(a);
		Look(b);
		Check("who sees fewer doesn't take them back", Say(a, seenA, 1000, 1000, 20, 4), TS_EOpforSay.NOTHING);

		seenB.m_iCount = 2;
		seenA.m_iCount = 2;
		PassTime(60);
		Look(a);
		Look(b);
		Check("both have seen them fall: fewer now", Say(a, seenA, 1000, 1000, 20, 2), TS_EOpforSay.UPDATE, 1, 1000, 2);
	}

	//--------------------------------------------------------------------------
	protected void Nerves()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		TS_OpforUnit c = AddUnit(3);
		TS_OpforContact seenA = See(a, 1000, 1000, 0, 4);
		TS_OpforContact seenB = See(b, 1000, 1000, 0, 4);
		TS_OpforContact seenC = See(c, 1000, 1000, 0, 4);
		Say(a, seenA, 1000, 1000, 20, 4);
		Say(b, seenB, 1000, 1000, 40, 4);
		c.m_iMoraleLevel = 2;
		Check("a frightened one confirms, his number doesn't count", Say(c, seenC, 1000, 1200, 200, 15), TS_EOpforSay.CONFIRM, 1, 1000, 4);

		a.m_iMoraleLevel = 2;
		PassTime(60);
		Look(a);
		Look(b);
		Check("nor does his who reported them, once his nerve is gone", Say(a, seenA, 1000, 1200, 200, 15, true), TS_EOpforSay.NOTHING);
		Move(b, seenB, 1100, 1000);
		Check("a calm one takes over", Say(b, seenB, 1100, 1000, 40, 4), TS_EOpforSay.UPDATE, 1, 1100, 4);

		PassTime(240);
		Look(a);
		Check("nobody calm left: then his word is all there is", Say(a, seenA, 1000, 1200, 200, 15), TS_EOpforSay.UPDATE, 1, 1000, 15);
	}

	//--------------------------------------------------------------------------
	protected void Apart()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		TS_OpforContact seenA = See(a, 1000, 1000, 0, 4);
		Say(a, seenA, 1000, 1000, 20, 4);
		TS_OpforContact seenB = See(b, 1090, 1000, 10, 4);
		Check("others, 90 m further, both in view: a second contact, even if he puts them next to the first", Say(b, seenB, 1040, 1000, 20, 4), TS_EOpforSay.NEW, 2, 1040, 4);

		TS_OpforUnit c = AddUnit(3);
		TS_OpforContact seenC = See(c, 1000, 1030, 20, 4);
		Check("other men of the same squad, 30 m apart: the same contact", Say(c, seenC, 1000, 1050, 30, 4), TS_EOpforSay.CONFIRM, 1, 1000, 4);

		TS_OpforContact second = See(a, 1000, 1110, 30, 4);
		Check("two contacts of one leader stay two", Say(a, second, 1000, 1070, 20, 4), TS_EOpforSay.NEW, 3, 1000, 4);

		PassTime(60);
		Look(a);
		Move(c, seenC, 1000, 1400);
		Check("they part, each squad follows its own: a new contact", Say(c, seenC, 1000, 1400, 30, 4), TS_EOpforSay.NEW, 4, 1000, 4);
	}

	//--------------------------------------------------------------------------
	protected void Later()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		Say(a, See(a, 1000, 1000, 0, 4), 1000, 1000, 20, 4);
		PassTime(300);
		Check("the same men 400 m away five minutes later: nobody can know that", Say(b, See(b, 1400, 1000, 0, 4), 1400, 1000, 20, 4), TS_EOpforSay.NEW, 2, 1400, 4);
		a.m_aContacts.Clear();      // he has forgotten them after three minutes
		a.m_aSightings.Clear();
		Check("five minutes later at the same place: the known one", Say(a, See(a, 1040, 1000, 5, 4), 1040, 1000, 20, 4), TS_EOpforSay.STILL, 1, 1040, 4);
		PassTime(660);
		Check("eleven minutes later: a new one", Say(b, See(b, 1040, 1000, 5, 4), 1040, 1000, 20, 4), TS_EOpforSay.NEW, 3, 1040, 4);
	}

	//--------------------------------------------------------------------------
	protected void Vehicles()
	{
		Reset();
		TS_OpforUnit a = AddUnit(1);
		TS_OpforUnit b = AddUnit(2);
		TS_OpforUnit c = AddUnit(3);
		Say(a, See(a, 1000, 1000, 0, 4), 1000, 1000, 20, 4);
		Check("a vehicle next to men on foot is a contact of its own", Say(a, See(a, 1000, 1010, 10, 1, "car", "Humvee"), 1000, 1010, 20, 0), TS_EOpforSay.NEW, 2, 1000, 0);
		Check("the same vehicle, seen by another squad", Say(b, See(b, 1000, 1010, 10, 1, "car", "Humvee"), 1000, 1060, 60, 0), TS_EOpforSay.CONFIRM, 2, 1000, 0);
		Check("another one just like it, 20 m further", Say(c, See(c, 1000, 1030, 11, 1, "car", "Humvee"), 1000, 1030, 20, 0), TS_EOpforSay.NEW, 3, 1000, 0);
		PassTime(120);
		Check("another type at the same place", Say(b, See(b, 1000, 1010, 12, 1, "apc", "LAV"), 1000, 1010, 20, 0), TS_EOpforSay.NEW, 4, 1000, 0);
	}

	//==========================================================================
	// Tools
	//==========================================================================
	protected void Reset()
	{
		m_Registry = new TS_OpforRegistry();
		m_Net = new TS_OpforContactNet();
		m_Net.Start(m_Registry, m_Tuning);
	}

	//--------------------------------------------------------------------------
	//! Not "Wait": the script language swallows a call by that name without a word
	protected void PassTime(int seconds)
	{
		m_iNow += seconds * 1000;
	}

	//--------------------------------------------------------------------------
	protected TS_OpforUnit AddUnit(int gid)
	{
		TS_OpforUnit unit = new TS_OpforUnit();
		unit.m_iGid = gid;
		m_Registry.GetUnits().Insert(unit);
		return unit;
	}

	//--------------------------------------------------------------------------
	//! He sees enemies number first, first + 1...
	protected TS_OpforContact See(notnull TS_OpforUnit unit, float x, float z, int first, int count, string type = "inf", string name = "")
	{
		TS_OpforContact contact = new TS_OpforContact();
		unit.m_iLastCid++;
		contact.m_iCid = unit.m_iLastCid;
		contact.m_sType = type;
		contact.m_sName = name;
		contact.m_iCount = count;
		unit.m_aContacts.Insert(contact);
		for (int i = 0; i < count; i++)
		{
			TS_OpforSighting sighting = new TS_OpforSighting();
			sighting.m_Enemy = m_aEnemies[first + i];
			sighting.m_sType = type;
			sighting.m_Contact = contact;
			unit.m_aSightings.Insert(sighting);
		}

		Move(unit, contact, x, z);
		return contact;
	}

	//--------------------------------------------------------------------------
	protected void Move(notnull TS_OpforUnit unit, notnull TS_OpforContact contact, float x, float z)
	{
		contact.m_vPos = Vector(x, 0, z);
		contact.m_iSeenAt = m_iNow;
		foreach (TS_OpforSighting sighting : unit.m_aSightings)
		{
			if (sighting.m_Contact != contact)
				continue;

			sighting.m_vPos = contact.m_vPos;
			sighting.m_iSeenAt = m_iNow;
		}
	}

	//--------------------------------------------------------------------------
	//! He still has eyes on all he saw
	protected void Look(notnull TS_OpforUnit unit)
	{
		foreach (TS_OpforContact contact : unit.m_aContacts)
		{
			Move(unit, contact, contact.m_vPos[0], contact.m_vPos[2]);
		}
	}

	//--------------------------------------------------------------------------
	protected TS_EOpforSay Say(notnull TS_OpforUnit unit, notnull TS_OpforContact contact, int x, int z, int err, int count, bool grew = false)
	{
		TS_OpforNetContact said = new TS_OpforNetContact();
		said.m_iGid = unit.m_iGid;
		said.m_iCid = contact.m_iCid;
		said.m_sSeenType = contact.m_sType;
		said.m_sSeenName = contact.m_sName;
		said.m_sType = contact.m_sType;
		said.m_sName = contact.m_sName;
		said.m_iX = x;
		said.m_iZ = z;
		said.m_iErr = err;
		said.m_iCount = count;
		said.m_iMorale = unit.GetMoraleLevel();
		TS_OpforNetContact stands;
		TS_EOpforSay say = m_Net.Tell(unit, contact, said, grew, m_iNow, stands);
		m_Stands = stands;
		return say;
	}

	//--------------------------------------------------------------------------
	protected void Check(string what, TS_EOpforSay say, TS_EOpforSay wanted, int nid = 0, int x = 0, int count = 0)
	{
		string got = typename.EnumToString(TS_EOpforSay, say);
		bool good = say == wanted;
		if (m_Stands)
		{
			got += string.Format(" #%1 x=%2 count=%3", m_Stands.m_iNid, m_Stands.m_iX, m_Stands.m_iCount);
			good = good && m_Stands.m_iNid == nid && m_Stands.m_iX == x && m_Stands.m_iCount == count;
		}

		string word = "WRONG";
		if (good)
			word = "ok";

		string line = "RULE " + word + " " + what + " | " + got;
		if (!good)
			line += string.Format(", wanted %1 #%2 x=%3 count=%4", typename.EnumToString(TS_EOpforSay, wanted), nid, x, count);

		AiTestbed.Log(line);
	}
}

modded class AiTestbed
{
	override protected void Run(string line)
	{
		if (line == "contactrules")
		{
			AiTestbedContacts rules = new AiTestbedContacts();
			rules.Run(TS_OpforComponent.s_Instance.Testbed_GetRegistry());
			return;
		}

		super.Run(line);
	}
}
